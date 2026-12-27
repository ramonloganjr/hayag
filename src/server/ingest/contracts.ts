import { once } from 'node:events';
import { sql } from 'drizzle-orm';
import { db, pg } from '../../db/client.ts';
import type { QualityIssue } from '../../db/schema.ts';
import { regionCodeOf } from '../../domain/regions.ts';
import type { WorkType } from '../../domain/vocab.ts';
import { formatInt } from '../../lib/format.ts';
import { collapse } from '../../lib/text.ts';
import { AppError } from '../errors.ts';
import type { Cell, Row } from './parse.ts';
import { toIsoDate, toNumber } from './profile.ts';

/** Accepts the DPWH transparency layout and common variants of its column names. */
const ALIASES = {
  contractNo: ['contractid', 'contract_id', 'contractno', 'contract_no', 'contractnumber'],
  description: ['description', 'projectdescription', 'project_description', 'contract_description', 'projecttitle'],
  category: ['category', 'typeofwork', 'type_of_work', 'infra_type'],
  status: ['status'],
  budget: ['budget', 'contractcost', 'contract_cost', 'amount', 'contract_amount', 'abc'],
  amountPaid: ['amountpaid', 'amount_paid'],
  progress: ['progress'],
  office: ['location.province', 'districtengineeringoffice', 'implementingoffice', 'province'],
  region: ['location.region', 'region'],
  contractor: ['contractor', 'contractors', 'supplier', 'awardee'],
  startedOn: ['startdate', 'start_date'],
  completedOn: ['completiondate', 'completion_date', 'completiondateactual'],
  year: ['infrayear', 'infra_year', 'year', 'fundingyear'],
  program: ['programname', 'program_name', 'program'],
  fundSource: ['sourceoffunds', 'source_of_funds'],
  lat: ['latitude', 'lat'],
  lng: ['longitude', 'lng', 'lon'],
} as const;
type Field = keyof typeof ALIASES;

const REQUIRED: Field[] = ['contractNo', 'description', 'contractor', 'region'];

export function mapColumns(headers: string[]): Partial<Record<Field, string>> {
  const byKey = new Map(headers.map((h) => [h.toLowerCase().replace(/\s+/g, ''), h]));
  const map: Partial<Record<Field, string>> = {};
  for (const [field, names] of Object.entries(ALIASES) as [Field, readonly string[]][])
    for (const n of names)
      if (byKey.has(n)) {
        map[field] = byKey.get(n)!;
        break;
      }
  return map;
}

/** One contractor in a contract. Joint ventures list several, separated by slashes. */
export type ContractorRef = {
  key: string;
  name: string;
  formerName: string | null;
  licenseNo: string | null;
  licenseFlag: string | null;
};

export function parseContractors(raw: string | null): ContractorRef[] {
  if (!raw) return [];
  const seen = new Map<string, ContractorRef>();
  for (const part of raw.split(/(?<=\))\s*\/\s*/)) {
    let s = collapse(part);
    const tail = /\(\s*(?:\[([A-Z ]+)\]\s*)?(\d{2,7})\s*\)$/.exec(s);
    if (tail) s = s.slice(0, tail.index).trim();
    // The source cuts long names short, so the closing bracket after FORMERLY may be missing.
    const former = /\(?\s*FORMERLY\s*:?\s*(.*?)\)?$/i.exec(s);
    const name = collapse(former ? s.slice(0, former.index) : s).replace(/[\s(]+$/, '');
    if (!name) continue;
    const licenseNo = tail?.[2] ?? null;
    const key = licenseNo
      ? `lic:${licenseNo}`
      : `name:${name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim()}`;
    seen.set(key, {
      key,
      name,
      formerName: former?.[1] && former[1].length > 3 ? collapse(former[1]) : null,
      licenseNo,
      licenseFlag: tail?.[1]?.trim() ?? null,
    });
  }
  return [...seen.values()];
}

/** The source mixes work types with budget labels such as “GAA 2025 SSP”. Those cannot be classified. */
export function workTypeOf(category: string | null): WorkType {
  if (!category) return 'Not classified by source';
  const c = category.toLowerCase();
  if (c.includes(',')) return 'Several types';
  if (c.startsWith('building')) return 'Buildings and facilities';
  if (c.startsWith('road')) return 'Roads';
  if (c.startsWith('flood')) return 'Flood control and drainage';
  if (c.startsWith('bridge')) return 'Bridges';
  if (c.startsWith('water')) return 'Water supply and storage';
  return 'Not classified by source';
}

const inPhilippines = (lat: number, lng: number) => lat >= 4 && lat <= 21.5 && lng >= 116 && lng <= 127;

const esc = (v: string | number | null) => (v === null ? '\\N' : String(v).replace(/\\/g, '\\\\').replace(/\t/g, ' ').replace(/\r?\n/g, ' '));

export type ContractLoad = {
  rowsIn: number;
  rowsOut: number;
  steps: { name: string; detail: string; rowsIn: number; rowsOut: number }[];
  issues: QualityIssue[];
};

/** Loads a contracts file with COPY. The whole load succeeds or nothing changes. */
export async function loadContracts(versionId: string, rows: AsyncIterable<Row>, headers: string[]): Promise<ContractLoad> {
  const map = mapColumns(headers);
  const lacking = REQUIRED.filter((f) => !map[f]);
  if (lacking.length) throw new AppError(422, `This file is missing columns the contracts table needs: ${lacking.join(', ')}.`);
  const get = (row: Row, f: Field): Cell => (map[f] ? (row[map[f]!] ?? null) : null);
  const str = (v: Cell) => (v === null || String(v).trim() === '' ? null : collapse(String(v)));

  const n = {
    in: 0,
    out: 0,
    noId: 0,
    repeated: 0,
    noBudget: 0,
    noContractor: 0,
    reversed: 0,
    noPoint: 0,
    outside: 0,
    unknownRegion: 0,
    noPaid: 0,
    unclassified: 0,
  };
  const seen = new Set<string>();

  await pg.begin(async (tx) => {
    await tx`DELETE FROM contracts WHERE version_id = ${versionId}`;
    await tx`CREATE TEMP TABLE stage_refs (contract_no text, key text, share smallint, name text, former_name text, license_no text, license_flag text) ON COMMIT DROP`;

    const main =
      await tx`COPY contracts (version_id,row_number,contract_no,description,category,work_type,status,budget,amount_paid,progress,office,region,region_code,contractor_raw,started_on,completed_on,year,program,fund_source,lat,lng,flags) FROM STDIN`.writable();
    const refs: string[] = [];
    let buffer: string[] = [];
    const flush = async () => {
      if (buffer.length === 0) return;
      const ok = main.write(buffer.join(''));
      buffer = [];
      if (!ok) await once(main, 'drain');
    };

    for await (const row of rows) {
      n.in++;
      const contractNo = str(get(row, 'contractNo'));
      if (!contractNo) {
        n.noId++;
        continue;
      }
      if (seen.has(contractNo)) {
        n.repeated++;
        continue;
      }
      seen.add(contractNo);

      const flags: string[] = [];
      const budget = toNumber(get(row, 'budget'));
      if (!budget) {
        flags.push('budget_not_stated');
        n.noBudget++;
      }
      const paid = toNumber(get(row, 'amountPaid'));
      if (!paid) n.noPaid++;
      const contractorRaw = str(get(row, 'contractor'));
      if (!contractorRaw) {
        flags.push('contractor_not_stated');
        n.noContractor++;
      }
      const start = toIsoDate(get(row, 'startedOn'));
      const end = toIsoDate(get(row, 'completedOn'));
      if (start && end && end < start) {
        flags.push('dates_reversed');
        n.reversed++;
      }
      let lat = toNumber(get(row, 'lat'));
      let lng = toNumber(get(row, 'lng'));
      if (!lat || !lng) {
        lat = lng = null;
        n.noPoint++;
      } else if (!inPhilippines(lat, lng)) {
        flags.push('location_outside_philippines');
        lat = lng = null;
        n.outside++;
      }
      const region = str(get(row, 'region'));
      const regionCode = regionCodeOf(region);
      if (!regionCode) n.unknownRegion++;
      const category = str(get(row, 'category'));
      const workType = workTypeOf(category);
      if (workType === 'Not classified by source') n.unclassified++;

      buffer.push(
        [
          versionId,
          n.in,
          contractNo,
          str(get(row, 'description')) ?? '(no description)',
          category,
          workType,
          str(get(row, 'status')),
          budget || null,
          paid || null,
          toNumber(get(row, 'progress')),
          str(get(row, 'office')),
          region,
          regionCode,
          contractorRaw,
          start,
          end,
          toNumber(get(row, 'year')),
          str(get(row, 'program')),
          str(get(row, 'fundSource')),
          lat,
          lng,
          `{${flags.join(',')}}`,
        ]
          .map(esc)
          .join('\t') + '\n',
      );
      const parties = parseContractors(contractorRaw);
      for (const c of parties) refs.push([contractNo, c.key, parties.length, c.name, c.formerName, c.licenseNo, c.licenseFlag].map(esc).join('\t') + '\n');
      n.out++;
      if (buffer.length >= 2000) await flush();
    }
    await flush();
    main.end();
    await once(main, 'finish');

    const side = await tx`COPY stage_refs FROM STDIN`.writable();
    for (let i = 0; i < refs.length; i += 5000) if (!side.write(refs.slice(i, i + 5000).join(''))) await once(side, 'drain');
    side.end();
    await once(side, 'finish');

    await tx`INSERT INTO contract_contractors (contract_id, contractor_key, share)
      SELECT c.id, s.key, s.share FROM stage_refs s JOIN contracts c ON c.version_id = ${versionId} AND c.contract_no = s.contract_no
      ON CONFLICT DO NOTHING`;

    await tx`TRUNCATE contractors`;
    // The most common spelling for a license number becomes the display name. Others are kept as variants.
    await tx`INSERT INTO contractors (key, name, former_name, license_no, license_flag, name_variants, contract_count, solo_value, joint_value, first_year, last_year)
      SELECT s.key,
             mode() WITHIN GROUP (ORDER BY s.name),
             mode() WITHIN GROUP (ORDER BY s.former_name) FILTER (WHERE s.former_name IS NOT NULL),
             max(s.license_no),
             max(s.license_flag),
             (array_agg(DISTINCT s.name))[1:20],
             count(*),
             coalesce(sum(c.budget) FILTER (WHERE s.share = 1), 0),
             coalesce(sum(c.budget) FILTER (WHERE s.share > 1), 0),
             min(c.year), max(c.year)
      FROM stage_refs s JOIN contracts c ON c.version_id = ${versionId} AND c.contract_no = s.contract_no
      GROUP BY s.key`;

    await tx`DELETE FROM contract_stats`;
    await tx`INSERT INTO contract_stats (version_id, region_code, year, work_type, status, contracts, with_budget, budget)
      SELECT version_id, coalesce(region_code, '--'), coalesce(year, 0), work_type, coalesce(status, 'Not stated'),
             count(*), count(budget), coalesce(sum(budget), 0)
      FROM contracts WHERE version_id = ${versionId} GROUP BY 1,2,3,4,5`;
  });
  await db.execute(sql`ANALYZE contracts, contract_contractors, contractors, contract_stats`);

  const issue = (code: string, rows: number, message: string, severity: QualityIssue['severity'] = 'warning') =>
    rows ? [{ code, severity, message, rows }] : [];
  return {
    rowsIn: n.in,
    rowsOut: n.out,
    steps: [
      { name: 'Remove rows without a contract number', detail: 'A contract cannot be cited without its number.', rowsIn: n.in, rowsOut: n.in - n.noId },
      {
        name: 'Keep the first row for each contract number',
        detail: 'Later rows with the same number are counted here and stay in the original file.',
        rowsIn: n.in - n.noId,
        rowsOut: n.out,
      },
      {
        name: 'Treat zero amounts as not stated',
        detail: `The source prints 0 where it has no figure. This applies to ${formatInt(n.noBudget)} budgets and ${formatInt(n.noPaid)} payments.`,
        rowsIn: n.out,
        rowsOut: n.out,
      },
      {
        name: 'Sort categories into work types',
        detail: `${formatInt(n.unclassified)} rows carry a budget label instead of a type of work, so they are shown as not classified.`,
        rowsIn: n.out,
        rowsOut: n.out,
      },
      {
        name: 'Check coordinates',
        detail: `${formatInt(n.outside)} points fall outside the Philippines and are not mapped. ${formatInt(n.noPoint)} rows have no point.`,
        rowsIn: n.out,
        rowsOut: n.out,
      },
      {
        name: 'Identify contractors by license number',
        detail: 'Joint ventures are split, and each member is matched by the license number printed after its name.',
        rowsIn: n.out,
        rowsOut: n.out - n.noContractor,
      },
    ],
    issues: [
      ...issue('no_contract_number', n.noId, 'Rows without a contract number were not loaded.', 'error'),
      ...issue('repeated_contract', n.repeated, 'Rows repeat a contract number already loaded.'),
      ...issue('budget_not_stated', n.noBudget, 'Contracts have no budget figure. They are left out of peso totals.'),
      ...issue('paid_not_stated', n.noPaid, 'Contracts have no payment figure. Do not read this as unpaid.'),
      ...issue('contractor_not_stated', n.noContractor, 'Contracts name no contractor, mostly because they are still in procurement.', 'info'),
      ...issue('dates_reversed', n.reversed, 'Contracts have a completion date before the start date.'),
      ...issue('no_location', n.noPoint, 'Contracts have no coordinates.', 'info'),
      ...issue('outside_philippines', n.outside, 'Contracts have coordinates outside the Philippines.'),
      ...issue('unknown_region', n.unknownRegion, 'Contracts have a region name we could not match.'),
    ],
  };
}
