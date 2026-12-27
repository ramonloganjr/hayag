import { z } from 'zod';
import { CASE_STAGE_KEYS, CASE_TYPE_KEYS, CITIZENSHIP_FINDING_KEYS, DOCUMENT_KIND_KEYS, WORK_TYPES } from '../domain/vocab.ts';

/**
 * The public API in one place. Routes validate against these schemas, and the
 * OpenAPI file and the developer page are generated from them, so the
 * documentation cannot drift from what the server accepts.
 */
const word = (d: string) => z.string().trim().min(1).max(200).describe(d).optional();
const page = z.coerce.number().int().min(1).max(400).describe('Page number, starting at 1.').optional();
const per = z.coerce.number().int().min(1).max(100).describe('Results per page, up to 100. Default 25.').optional();
const format = z.enum(['json', 'csv']).describe('Response format. Default json.').optional();
const region = z
  .string()
  .regex(/^\d{2}$/, 'Use a two-digit region code.')
  .describe('Two-digit region code, such as 07 for Central Visayas.')
  .optional();
const year = z.coerce.number().int().min(1900).max(2100).describe('Four-digit year.').optional();
const list = { page, per, format };
const workType = z.enum(WORK_TYPES).describe('Type of work, as we group the source’s categories.').optional();

export const Q = {
  search: z.object({
    q: z.string().trim().min(2).max(120).describe('Words to look for.'),
    view: z.enum(['full', 'suggest']).describe('suggest returns a short list for a search box.').optional(),
  }),
  summary: z.object({}),
  officials: z.object({
    q: word('Name to look for. Small spelling differences are allowed.'),
    office: word('Office code, such as senator, governor or mayor.'),
    region,
    party: word('Party name as printed in the roster.'),
    status: z.enum(['current', 'former', 'all']).describe('Default current.').optional(),
    sort: z.enum(['name', 'office', 'recent']).describe('Default office.').optional(),
    ...list,
  }),
  one: z.object({}),
  citizenship: z.object({
    finding: z.enum(CITIZENSHIP_FINDING_KEYS).describe('Kind of finding.').optional(),
    country: word('Other country involved.'),
    format,
  }),
  disclosures: z.object({ year, format }),
  cases: z.object({
    q: word('Words, docket number or name.'),
    stage: z.enum(CASE_STAGE_KEYS).describe('How far the case has gone.').optional(),
    type: z.enum(CASE_TYPE_KEYS).describe('Kind of case.').optional(),
    ...list,
  }),
  documents: z.object({
    q: word('Words in the title, or in the text of laws and decisions.'),
    kind: z.enum(DOCUMENT_KIND_KEYS).describe('Kind of document.').optional(),
    topic: word('Topic, such as citizenship.'),
    source: word('Source slug, such as lawphil.'),
    sort: z.enum(['date', 'title', 'relevance']).optional(),
    ...list,
  }),
  contracts: z.object({
    q: word('Words in the description, contract number or contractor.'),
    region,
    year,
    workType,
    status: word('Status as printed in the source.'),
    contractor: word('Contractor key, such as lic:15906.'),
    sort: z.enum(['budget', 'recent', 'relevance']).describe('Default budget, largest first.').optional(),
    ...list,
  }),
  contractStats: z.object({
    by: z.enum(['year', 'region', 'workType', 'status']).describe('How to group the totals.'),
    region,
    year,
    workType,
    status: word('Status.'),
    format,
  }),
  contractors: z.object({ q: word('Company name.'), sort: z.enum(['count', 'value', 'name']).optional(), ...list }),
  relationships: z.object({ format }),
  connections: z.object({
    focus: z
      .string()
      .max(200)
      .regex(/^(person|organization|case|contractor):.+$/, 'Use kind:reference, for example person:tito-sotto.')
      .describe('Where to start: person:slug, organization:slug, case:slug or contractor:key.'),
  }),
  datasets: z.object({}),
  datasetRows: z.object({
    v: z.coerce.number().int().min(1).describe('Version number. Default is the newest loaded one.').optional(),
    q: word('Text to find in any column.'),
    ...list,
  }),
  sources: z.object({ format }),
} as const;

export type EndpointInfo = { path: string; title: string; about: string; query: z.ZodObject; example: string; csv: boolean };
const e = (path: string, title: string, about: string, query: z.ZodObject, example: string): EndpointInfo => ({
  path,
  title,
  about,
  query,
  example,
  csv: 'format' in query.shape,
});

export const ENDPOINTS: EndpointInfo[] = [
  e('/search', 'Search everything', 'Looks through officials, cases, documents, contractors and contracts at once.', Q.search, '/search?q=cayetano'),
  e('/summary', 'What the platform holds', 'Live counts of public records, records waiting for review, and seats covered.', Q.summary, '/summary'),
  e('/officials', 'List officials', 'Sitting and former officials with their most relevant term of office.', Q.officials, '/officials?office=senator'),
  e(
    '/officials/{slug}',
    'One official',
    'Terms of office, and any published citizenship, disclosure and case records, with sources.',
    Q.one,
    '/officials/tito-sotto',
  ),
  e('/citizenship', 'List citizenship records', 'Published rulings and official records on citizenship, each with its sources.', Q.citizenship, '/citizenship'),
  e(
    '/disclosures',
    'List financial disclosures',
    'Published statements of assets, liabilities and net worth. Republic Act No. 6713 limits how they may be used.',
    Q.disclosures,
    '/disclosures',
  ),
  e('/cases', 'List cases', 'Published cases with their current stage. A charge is not a finding of guilt.', Q.cases, '/cases'),
  e('/cases/{slug}', 'One case', 'The case, its events in order, the officials and companies named, and its sources.', Q.one, '/cases/example'),
  e(
    '/documents',
    'List documents',
    'Laws, decisions, rosters and reports. Search covers the full text of laws and decisions.',
    Q.documents,
    '/documents?q=dual+allegiance&kind=decision',
  ),
  e('/documents/{slug}', 'One document', 'Details, versions with fingerprints, and the text where we may share it.', Q.one, '/documents/ra-9225'),
  e(
    '/contracts',
    'List public works contracts',
    'Search and filter every contract in the newest dataset. Budgets are not payments.',
    Q.contracts,
    '/contracts?workType=Flood+control+and+drainage&region=17&per=5',
  ),
  e('/contracts/stats', 'Contract totals', 'Number of contracts and total budgets, grouped one way.', Q.contractStats, '/contracts/stats?by=year'),
  e('/contracts/{no}', 'One contract', 'A single contract by its number, with each contractor named on it.', Q.one, '/contracts/25E00012'),
  e(
    '/contractors',
    'List contractors',
    'Companies named in the contracts, with totals held alone and shared.',
    Q.contractors,
    '/contractors?q=construction&per=5',
  ),
  e('/contractors/{key}', 'One contractor', 'Totals by year and region, and joint-venture partners.', Q.one, '/contractors/lic:15906'),
  e(
    '/relationships',
    'List documented relationships',
    'Published links between officials, companies and organizations, with sources.',
    Q.relationships,
    '/relationships',
  ),
  e(
    '/connections',
    'Connections around one record',
    'The nodes and lines the connections diagram draws.',
    Q.connections,
    '/connections?focus=person:tito-sotto',
  ),
  e('/datasets', 'List datasets', 'Public datasets with their newest version.', Q.datasets, '/datasets'),
  e('/datasets/{slug}', 'One dataset', 'Columns, known problems, processing steps and versions.', Q.one, '/datasets/dpwh-contracts'),
  e(
    '/datasets/{slug}/rows',
    'Rows of a dataset',
    'Rows as they appear in the file. Contracts have their own address.',
    Q.datasetRows,
    '/datasets/example/rows',
  ),
  e('/sources', 'List sources', 'Every source, whether it lets software in, and its limits.', Q.sources, '/sources'),
];

export function openapi(origin: string) {
  const paths: Record<string, unknown> = {};
  for (const x of ENDPOINTS) {
    const schema = z.toJSONSchema(x.query, { io: 'input' }) as { properties?: Record<string, Record<string, unknown>>; required?: string[] };
    paths[x.path] = {
      get: {
        summary: x.title,
        description: x.about,
        operationId: x.path.replace(/[{}]/g, '').split('/').filter(Boolean).join('_') + (x.path.includes('{') ? '_one' : ''),
        parameters: [
          ...[...x.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } })),
          ...Object.entries(schema.properties ?? {}).map(([name, { description, ...rest }]) => ({
            name,
            in: 'query',
            required: schema.required?.includes(name) ?? false,
            ...(description ? { description } : {}),
            schema: rest,
          })),
        ],
        responses: {
          200: {
            description: 'Success',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/Result' } },
              ...(x.csv ? { 'text/csv': { schema: { type: 'string' } } } : {}),
            },
          },
          400: { $ref: '#/components/responses/Problem' },
          ...(x.path.includes('{') ? { 404: { $ref: '#/components/responses/Problem' } } : {}),
          429: { $ref: '#/components/responses/Problem' },
        },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Hayag public API',
      version: '1.0.0',
      description: 'Read-only access to every published record. No key is needed. Unpublished records are never returned.',
    },
    servers: [{ url: `${origin}/api/v1` }],
    paths,
    components: {
      schemas: {
        Result: {
          type: 'object',
          required: ['data'],
          properties: {
            data: { description: 'One record, or a list of records.' },
            meta: {
              type: 'object',
              properties: {
                total: { type: 'integer' },
                page: { type: 'integer' },
                per: { type: 'integer' },
                pages: { type: 'integer' },
                note: { type: 'string' },
              },
            },
          },
        },
        Problem: {
          type: 'object',
          required: ['title', 'status'],
          properties: {
            type: { type: 'string' },
            title: { type: 'string' },
            status: { type: 'integer' },
            errors: { type: 'object', additionalProperties: { type: 'string' } },
          },
        },
      },
      responses: {
        Problem: {
          description: 'The request could not be completed.',
          content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
        },
      },
    },
  };
}
