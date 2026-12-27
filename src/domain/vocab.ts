/**
 * The platform's controlled vocabulary.
 *
 * Every label a reader sees for evidence, case stage or verification comes from
 * this file, so the same word always means the same thing across the site.
 */

type Meta<K extends string> = Record<K, { label: string; plain: string }>;

const keys = <K extends string>(m: Record<K, unknown>) => Object.keys(m) as [K, ...K[]];

/* ---------------------------------------------------------------- Evidence */

/**
 * How strong the best supporting source is, strongest first.
 * `weight` drives the ink mark: 4 is a filled mark, 0 is a split mark.
 */
export const EVIDENCE = {
  court_ruling: {
    label: 'Court ruling',
    plain: 'A court or tribunal decided this, and the decision is on file.',
    weight: 4,
  },
  official_record: {
    label: 'Official record',
    plain: 'A government agency or legislature published this record.',
    weight: 3,
  },
  official_statement: {
    label: 'Official statement',
    plain: 'An official said this publicly. A statement is not proof on its own.',
    weight: 2,
  },
  news_report: {
    label: 'News report',
    plain: 'A named news organization reported this. We have not seen the underlying document.',
    weight: 2,
  },
  open_dataset: {
    label: 'Open dataset',
    plain: 'This comes from a public dataset compiled by a third party.',
    weight: 1,
  },
  conflicting: {
    label: 'Sources conflict',
    plain: 'Credible sources disagree. No conclusion is drawn.',
    weight: 0,
  },
} as const satisfies Record<string, { label: string; plain: string; weight: 0 | 1 | 2 | 3 | 4 }>;
export type Evidence = keyof typeof EVIDENCE;
export const EVIDENCE_KEYS = keys(EVIDENCE);

/* ------------------------------------------------------------ Verification */

export const VERIFICATION = {
  unverified_import: {
    label: 'Imported, not yet checked',
    plain: 'Loaded from the named source. A person has not yet compared it with an official record.',
  },
  awaiting_review: {
    label: 'Awaiting review',
    plain: 'Prepared for review. Not published.',
  },
  human_verified: {
    label: 'Checked by a reviewer',
    plain: 'A reviewer compared this record with its sources and approved it.',
  },
  disputed: {
    label: 'Disputed',
    plain: 'Someone has formally challenged this record. The challenge is being reviewed.',
  },
  superseded: {
    label: 'Superseded',
    plain: 'A later record replaces this one. It is kept for history.',
  },
} as const satisfies Meta<string>;
export type Verification = keyof typeof VERIFICATION;
export const VERIFICATION_KEYS = keys(VERIFICATION);

export const RECORD_STATE_KEYS = ['draft', 'pending_review', 'published', 'disputed', 'withdrawn'] as const;
export type RecordState = (typeof RECORD_STATE_KEYS)[number];
export const RECORD_STATE: Record<RecordState, string> = {
  draft: 'Draft',
  pending_review: 'Awaiting review',
  published: 'Published',
  disputed: 'Published, disputed',
  withdrawn: 'Withdrawn',
};
export const PUBLIC_STATES = ['published', 'disputed'] as const;
export const isPublic = (state: unknown) => (PUBLIC_STATES as readonly unknown[]).includes(state);

/* -------------------------------------------------------------- Case stages */

/**
 * The procedural ladder. `rank` orders the stages; `final` marks the ones where
 * guilt, liability or innocence has actually been settled.
 */
export const CASE_STAGE = {
  allegation: {
    label: 'Allegation',
    plain: 'Someone has made a public claim. No official body has acted on it.',
    rank: 1,
    final: false,
  },
  investigation: {
    label: 'Under investigation',
    plain: 'An official body is looking into it. Nobody has been charged.',
    rank: 2,
    final: false,
  },
  charged: {
    label: 'Charged',
    plain: 'Prosecutors filed a case in court. The accused is presumed innocent.',
    rank: 3,
    final: false,
  },
  on_trial: {
    label: 'On trial',
    plain: 'A court is hearing the case. The accused is presumed innocent.',
    rank: 4,
    final: false,
  },
  archived: {
    label: 'Archived',
    plain: 'The court paused the case, usually because an accused has not been found. It is not dismissed and can be revived.',
    // A case can be archived before any trial, so this never shows more progress than a charge.
    rank: 3,
    final: false,
  },
  decided_appealable: {
    label: 'Decided, can still be challenged',
    plain: 'There is a judgment, but a challenge or appeal is still possible or pending.',
    rank: 5,
    final: false,
  },
  convicted_final: {
    label: 'Convicted, final',
    plain: 'A court convicted the person and the judgment is final.',
    rank: 6,
    final: true,
  },
  acquitted: {
    label: 'Acquitted',
    plain: 'A court found the accused not guilty.',
    rank: 6,
    final: true,
  },
  dismissed: {
    label: 'Dismissed',
    plain: 'A court ended the case without a conviction.',
    rank: 6,
    final: true,
  },
  forfeiture_final: {
    label: 'Assets forfeited, final',
    plain: 'A court ordered assets turned over to the State. This is a civil judgment.',
    rank: 6,
    final: true,
  },
  resolved_other: {
    label: 'Resolved',
    plain: 'The proceeding ended in another way, described in the record.',
    rank: 6,
    final: true,
  },
} as const satisfies Record<string, { label: string; plain: string; rank: number; final: boolean }>;
export type CaseStage = keyof typeof CASE_STAGE;

/** The six ranks above, as the ladder drawn on the home page and on every case. */
export const CASE_LADDER = [
  ['Allegation', 'Someone has made a claim in public.'],
  ['Investigation', 'An official body is looking into it.'],
  ['Charge', 'Prosecutors have filed a case in court.'],
  ['Trial', 'A court is hearing the evidence.'],
  ['Judgment', 'A court has ruled, and the ruling can still be challenged.'],
  ['Final outcome', 'The matter is settled, either way.'],
] as const;
export const CASE_STAGE_KEYS = keys(CASE_STAGE);

export const CASE_TYPE = {
  plunder: { label: 'Plunder', plain: 'Republic Act No. 7080' },
  graft: { label: 'Graft and corrupt practices', plain: 'Republic Act No. 3019' },
  malversation: { label: 'Malversation', plain: 'Revised Penal Code, Article 217' },
  forfeiture: { label: 'Asset forfeiture', plain: 'Republic Act No. 1379' },
  impeachment: { label: 'Impeachment', plain: '1987 Constitution, Article XI' },
  quo_warranto: { label: 'Quo warranto', plain: 'Rules of Court, Rule 66' },
  election: { label: 'Election or eligibility case', plain: 'COMELEC or electoral tribunal' },
  administrative: { label: 'Administrative case', plain: 'Office of the Ombudsman or agency' },
  international: { label: 'International proceeding', plain: 'Foreign or international court' },
} as const satisfies Meta<string>;
export type CaseType = keyof typeof CASE_TYPE;
export const CASE_TYPE_KEYS = keys(CASE_TYPE);

export const CASE_EVENT_KIND = {
  allegation: 'Allegation reported',
  referral: 'Referred or recommended for charges',
  filing: 'Case filed',
  warrant: 'Arrest warrant',
  travel_order: 'Travel or passport order',
  arrest: 'Arrest or custody',
  bail: 'Bail',
  hearing: 'Hearing or trial',
  order: 'Court order',
  asset_order: 'Asset order',
  archive: 'Case archived',
  judgment: 'Judgment',
  acquittal: 'Acquittal',
  dismissal: 'Dismissal',
  appeal: 'Appeal or petition',
  clemency: 'Pardon or clemency',
  statement: 'Official statement',
} as const;
export type CaseEventKind = keyof typeof CASE_EVENT_KIND;
export const CASE_EVENT_KIND_KEYS = Object.keys(CASE_EVENT_KIND) as [CaseEventKind, ...CaseEventKind[]];

/* -------------------------------------------------------------- Citizenship */

export const CITIZENSHIP_FINDING = {
  ph_citizen_upheld: {
    label: 'Philippine citizenship upheld',
    plain: 'A court or tribunal ruled that the person is a Philippine citizen.',
    foreign: false,
  },
  natural_born_upheld: {
    label: 'Natural-born status upheld',
    plain: 'A court or tribunal ruled that the person is a natural-born Filipino.',
    foreign: false,
  },
  dual_by_birth: {
    label: 'Dual citizen by birth',
    plain: 'Two countries’ laws each treated the person as a citizen from birth. This is not dual allegiance.',
    foreign: true,
  },
  foreign_naturalized: {
    label: 'Naturalized in another country',
    plain: 'The record shows the person became a citizen of another country by their own act.',
    foreign: true,
  },
  renunciation_effective: {
    label: 'Foreign citizenship renounced',
    plain: 'The record shows a valid renunciation of foreign citizenship.',
    foreign: false,
  },
  renunciation_lacking: {
    label: 'Renunciation missing or ineffective',
    plain: 'A court or COMELEC ruled that the renunciation the law requires was not made, or was undone by later acts.',
    foreign: true,
  },
  not_ph_citizen: {
    label: 'Ruled not a Philippine citizen at the time',
    plain: 'A court ruled the person was not a Philippine citizen when the case was decided.',
    foreign: true,
  },
  unresolved_claim: {
    label: 'Unresolved claim',
    plain: 'Foreign citizenship has been claimed publicly, but no official document settles it.',
    foreign: false,
  },
} as const satisfies Record<string, { label: string; plain: string; foreign: boolean }>;
export type CitizenshipFinding = keyof typeof CITIZENSHIP_FINDING;
export const CITIZENSHIP_FINDING_KEYS = keys(CITIZENSHIP_FINDING);

/* ---------------------------------------------------- Sources and documents */

export const SOURCE_KIND = {
  court: 'Court or tribunal',
  legislature: 'Legislature',
  agency: 'Government agency',
  law_library: 'Law library',
  international: 'International body',
  news: 'News organization',
  open_data: 'Open data publisher',
} as const;
export type SourceKind = keyof typeof SOURCE_KIND;
export const SOURCE_KIND_KEYS = Object.keys(SOURCE_KIND) as [SourceKind, ...SourceKind[]];

export const ACCESS_STATUS = {
  open: { label: 'Open', plain: 'Our reader can retrieve documents directly.' },
  blocked: {
    label: 'Refuses automated access',
    plain: 'The site answers a browser but refuses software. We do not work around this. Documents are added by hand.',
  },
  unreachable: { label: 'Unreachable', plain: 'The site did not answer at the last check.' },
  unknown: { label: 'Not checked yet', plain: 'No check has run.' },
} as const satisfies Meta<string>;
export type AccessStatus = keyof typeof ACCESS_STATUS;
export const ACCESS_STATUS_KEYS = keys(ACCESS_STATUS);

export const DOCUMENT_KIND = {
  decision: 'Court decision',
  statute: 'Law',
  constitution: 'Constitution',
  issuance: 'Executive or agency issuance',
  disclosure: 'Financial disclosure',
  audit: 'Audit report',
  legislative: 'Legislative document',
  international: 'International document',
  dataset: 'Dataset',
  roster: 'Roster of officials',
  news: 'News report',
  research: 'Research publication',
} as const;
export type DocumentKind = keyof typeof DOCUMENT_KIND;
export const DOCUMENT_KIND_KEYS = Object.keys(DOCUMENT_KIND) as [DocumentKind, ...DocumentKind[]];

/** `full` rights mean we may show and offer the stored copy; `link_only` means we point to the publisher. */
export const RIGHTS = {
  public_domain: { label: 'Government work, no copyright', full: true },
  open_license: { label: 'Open license', full: true },
  link_only: { label: 'Publisher’s copyright, link only', full: false },
  restricted: { label: 'Restricted, staff only', full: false },
} as const;
export type Rights = keyof typeof RIGHTS;
export const RIGHTS_KEYS = Object.keys(RIGHTS) as [Rights, ...Rights[]];

/* ------------------------------------------------------------ Relationships */

export const RELATIONSHIP_KIND = {
  party_to: 'Party to case',
  company_named: 'Company named in case',
  co_owner_alleged: 'Alleged owner',
  owner: 'Owner',
  director: 'Director or officer',
  business_interest: 'Declared business interest',
  awarded: 'Awarded contracts by',
  office_held: 'Holds or held office in',
  succeeded: 'Succeeded',
  relative_declared: 'Relative in government, declared in SALN',
  beneficiary: 'Linked asset, ruled by court',
} as const;
export type RelationshipKind = keyof typeof RELATIONSHIP_KIND;
export const RELATIONSHIP_KIND_KEYS = Object.keys(RELATIONSHIP_KIND) as [RelationshipKind, ...RelationshipKind[]];

export const RELATIONSHIP_BASIS = {
  documented: {
    label: 'Documented',
    plain: 'The source states this relationship directly.',
  },
  alleged: {
    label: 'Alleged',
    plain: 'The source reports this as a claim that has not been proven.',
  },
  analytical: {
    label: 'Analytical',
    plain: 'We derived this by matching records. No source states it directly.',
  },
} as const satisfies Meta<string>;
export type RelationshipBasis = keyof typeof RELATIONSHIP_BASIS;
export const RELATIONSHIP_BASIS_KEYS = keys(RELATIONSHIP_BASIS);

/* -------------------------------------------------------- Record type names */

export const RECORD_TYPE = {
  person: 'Official',
  term: 'Term of office',
  citizenship: 'Citizenship record',
  disclosure: 'Financial disclosure',
  case: 'Legal case',
  case_event: 'Case event',
  relationship: 'Relationship',
  organization: 'Organization',
  document: 'Document',
  dataset: 'Dataset',
  contract: 'Contract',
} as const;
export type RecordType = keyof typeof RECORD_TYPE;
export const RECORD_TYPE_KEYS = Object.keys(RECORD_TYPE) as [RecordType, ...RecordType[]];

/** Records about identifiable people that can damage a reputation need legal review before publication. */
export const SENSITIVE_TYPES: ReadonlySet<RecordType> = new Set(['citizenship', 'disclosure', 'case', 'case_event', 'relationship']);

/* --------------------------------------------------------------- Submissions */

export const SUBMISSION_KIND = {
  correction: 'Something is wrong or out of date',
  dispute: 'I dispute this record about me or someone I represent',
  new_document: 'I have a public document to add',
} as const;
export type SubmissionKind = keyof typeof SUBMISSION_KIND;
export const SUBMISSION_KIND_KEYS = Object.keys(SUBMISSION_KIND) as [SubmissionKind, ...SubmissionKind[]];

export const SUBMISSION_STATE = {
  received: 'Received',
  in_review: 'In review',
  accepted: 'Accepted',
  declined: 'Declined',
} as const;
export type SubmissionState = keyof typeof SUBMISSION_STATE;
export const SUBMISSION_STATE_KEYS = Object.keys(SUBMISSION_STATE) as [SubmissionState, ...SubmissionState[]];

/** Groups we sort public works contracts into, from the source's own categories. */
export const WORK_TYPES = [
  'Roads',
  'Buildings and facilities',
  'Flood control and drainage',
  'Bridges',
  'Water supply and storage',
  'Several types',
  'Not classified by source',
] as const;
export type WorkType = (typeof WORK_TYPES)[number];
