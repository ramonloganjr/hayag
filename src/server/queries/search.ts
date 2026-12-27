import { listCases } from './findings.ts';
import { contractsVersion, listContractors, listContracts } from './contracts.ts';
import { listDocuments } from './documents.ts';
import { listOfficials } from './officials.ts';
import type { Viewer } from '../viewer.ts';

/** One query across officials, cases, documents, contractors and contracts. */
export async function searchAll(q: string, viewer: Viewer, per = 6) {
  const version = await contractsVersion();
  const [officials, cases, documents, contractors, contracts] = await Promise.all([
    listOfficials({ q, status: 'all', per }, viewer),
    listCases({ q, per }, viewer),
    listDocuments({ q, per }, viewer),
    listContractors({ q, per, sort: 'count' }),
    version ? listContracts(version.version.id, { q, per }) : null,
  ]);
  return { officials, cases, documents, contractors, contracts };
}
