import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import * as V from '../domain/vocab.ts';
import { REVIEW_STEP_KEYS, ROLE_KEYS } from '../domain/roles.ts';

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

const id = () => uuid('id').primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => at('created_at').notNull().defaultNow();
const updatedAt = () => at('updated_at').notNull().defaultNow();
const money = (name: string) => numeric(name, { precision: 20, scale: 2 });

/* ------------------------------------------------------------------- Enums */

export const roleEnum = pgEnum('role', ROLE_KEYS);
export const evidenceEnum = pgEnum('evidence_class', V.EVIDENCE_KEYS);
export const verificationEnum = pgEnum('verification_status', V.VERIFICATION_KEYS);
export const recordStateEnum = pgEnum('record_state', V.RECORD_STATE_KEYS);
export const recordTypeEnum = pgEnum('record_type', V.RECORD_TYPE_KEYS);
export const caseStageEnum = pgEnum('case_stage', V.CASE_STAGE_KEYS);
export const caseTypeEnum = pgEnum('case_type', V.CASE_TYPE_KEYS);
export const caseEventKindEnum = pgEnum('case_event_kind', V.CASE_EVENT_KIND_KEYS);
export const citizenshipEnum = pgEnum('citizenship_finding', V.CITIZENSHIP_FINDING_KEYS);
export const sourceKindEnum = pgEnum('source_kind', V.SOURCE_KIND_KEYS);
export const accessStatusEnum = pgEnum('access_status', V.ACCESS_STATUS_KEYS);
export const documentKindEnum = pgEnum('document_kind', V.DOCUMENT_KIND_KEYS);
export const rightsEnum = pgEnum('document_rights', V.RIGHTS_KEYS);
export const relationshipKindEnum = pgEnum('relationship_kind', V.RELATIONSHIP_KIND_KEYS);
export const relationshipBasisEnum = pgEnum('relationship_basis', V.RELATIONSHIP_BASIS_KEYS);
export const submissionKindEnum = pgEnum('submission_kind', V.SUBMISSION_KIND_KEYS);
export const submissionStateEnum = pgEnum('submission_state', V.SUBMISSION_STATE_KEYS);
export const reviewStepEnum = pgEnum('review_step', REVIEW_STEP_KEYS);
export const reviewStateEnum = pgEnum('review_state', ['open', 'approved', 'returned', 'rejected']);
export const reviewDecisionEnum = pgEnum('review_decision', ['pass', 'return', 'reject']);
export const citationSupportEnum = pgEnum('citation_support', ['supports', 'contradicts', 'context']);
export const jobStateEnum = pgEnum('job_state', ['queued', 'running', 'succeeded', 'failed']);
export const datasetTargetEnum = pgEnum('dataset_target', ['generic', 'contracts']);
export const datasetStateEnum = pgEnum('dataset_version_state', ['received', 'profiled', 'loaded', 'failed']);
export const levelEnum = pgEnum('jurisdiction_level', ['country', 'region', 'province', 'city', 'municipality', 'barangay', 'party_list']);
export const orgKindEnum = pgEnum('organization_kind', ['company', 'agency', 'court', 'party', 'nonprofit', 'international']);

/** Columns every publishable record shares. */
const publishable = () => ({
  state: recordStateEnum('state').notNull().default('pending_review'),
  verification: verificationEnum('verification').notNull().default('awaiting_review'),
  lastVerifiedAt: at('last_verified_at'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------- Accounts & sessions */

export const users = pgTable(
  'users',
  {
    id: id(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: roleEnum('role').notNull().default('contributor'),
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: at('last_login_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_email_key').on(sql`lower(${t.email})`)],
);

export const sessions = pgTable(
  'sessions',
  {
    /** SHA-256 of the cookie token. The token itself is never stored. */
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    lastSeenAt: at('last_seen_at').notNull().defaultNow(),
    expiresAt: at('expires_at').notNull(),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expiry_idx').on(t.expiresAt)],
);

export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: at('window_start').notNull(),
    hits: integer('hits').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

/* ------------------------------------------------------ Sources & documents */

export const sources = pgTable('sources', {
  id: id(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  organization: text('organization').notNull(),
  kind: sourceKindEnum('kind').notNull(),
  url: text('url').notNull(),
  holds: text('holds').notNull(),
  accessStatus: accessStatusEnum('access_status').notNull().default('unknown'),
  accessNote: text('access_note'),
  limitations: text('limitations'),
  license: text('license'),
  isEnabled: boolean('is_enabled').notNull().default(true),
  lastCheckedAt: at('last_checked_at'),
  createdAt: createdAt(),
});

export const sourceChecks = pgTable(
  'source_checks',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'cascade' }),
    checkedAt: at('checked_at').notNull().defaultNow(),
    httpStatus: integer('http_status'),
    latencyMs: integer('latency_ms'),
    outcome: accessStatusEnum('outcome').notNull(),
    note: text('note'),
  },
  (t) => [index('source_checks_source_idx').on(t.sourceId, t.checkedAt)],
);

export const documents = pgTable(
  'documents',
  {
    id: id(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    kind: documentKindEnum('kind').notNull(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => sources.id),
    /** Where our copy was read from. */
    url: text('url').notNull(),
    /** The issuing body's own page, when different from where we read it. */
    officialUrl: text('official_url'),
    docketNo: text('docket_no'),
    documentDate: date('document_date', { mode: 'string' }),
    publishedOn: date('published_on', { mode: 'string' }),
    rights: rightsEnum('rights').notNull(),
    summary: text('summary'),
    legalContext: text('legal_context'),
    topics: text('topics')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    retrievedAt: at('retrieved_at'),
    ...publishable(),
    search: tsvector('search').generatedAlwaysAs(
      sql`setweight(to_tsvector('english', hayag_unaccent(coalesce(title,'') || ' ' || coalesce(docket_no,''))), 'A') || setweight(to_tsvector('english', hayag_unaccent(coalesce(summary,''))), 'B')`,
    ),
  },
  (t) => [
    index('documents_search_idx').using('gin', t.search),
    index('documents_kind_idx').on(t.kind),
    index('documents_source_idx').on(t.sourceId),
    index('documents_date_idx').on(t.documentDate),
  ],
);

/** Immutable. A trigger rejects UPDATE and DELETE. */
export const documentVersions = pgTable(
  'document_versions',
  {
    id: id(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id),
    version: integer('version').notNull(),
    sha256: text('sha256').notNull(),
    byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
    mime: text('mime').notNull(),
    storageKey: text('storage_key'),
    retrievedFrom: text('retrieved_from').notNull(),
    retrievedAt: at('retrieved_at').notNull(),
    extractor: text('extractor').notNull(),
    pageCount: integer('page_count'),
    text: text('text'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    search: tsvector('search').generatedAlwaysAs(sql`to_tsvector('english', hayag_unaccent(left(coalesce(text,''), 600000)))`),
  },
  (t) => [
    uniqueIndex('document_versions_no_key').on(t.documentId, t.version),
    uniqueIndex('document_versions_sha_key').on(t.documentId, t.sha256),
    index('document_versions_search_idx').using('gin', t.search),
  ],
);

/** A detected change at the source, waiting for a person to look at it. */
export const sourceChanges = pgTable('source_changes', {
  id: id(),
  documentId: uuid('document_id')
    .notNull()
    .references(() => documents.id),
  detectedAt: at('detected_at').notNull().defaultNow(),
  fromVersion: integer('from_version'),
  toVersion: integer('to_version'),
  summary: text('summary').notNull(),
  acknowledgedBy: uuid('acknowledged_by'),
  acknowledgedAt: at('acknowledged_at'),
});

/* ------------------------------------------------------------------- People */

export const jurisdictions = pgTable(
  'jurisdictions',
  {
    id: id(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    level: levelEnum('level').notNull(),
    regionCode: text('region_code'),
    parentId: uuid('parent_id'),
    psgc: text('psgc'),
  },
  (t) => [index('jurisdictions_region_idx').on(t.regionCode)],
);

export const offices = pgTable('offices', {
  id: id(),
  code: text('code').notNull().unique(),
  title: text('title').notNull(),
  plural: text('plural').notNull(),
  branch: text('branch', { enum: ['executive', 'legislative', 'local', 'judicial'] }).notNull(),
  isElective: boolean('is_elective').notNull(),
  /** Citizenship rule that applies to the office, in plain words, with its legal basis. */
  citizenshipRule: text('citizenship_rule').notNull(),
  citizenshipBasis: text('citizenship_basis').notNull(),
  /** Seats that exist nationally, when fixed by law. Null when we have no sourced total. */
  seats: integer('seats'),
  sort: smallint('sort').notNull(),
});

export const people = pgTable(
  'people',
  {
    id: id(),
    slug: text('slug').notNull().unique(),
    fullName: text('full_name').notNull(),
    sortName: text('sort_name').notNull(),
    aliases: text('aliases')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    wikidataId: text('wikidata_id').unique(),
    wikipediaTitle: text('wikipedia_title'),
    ...publishable(),
    search: tsvector('search').generatedAlwaysAs(sql`to_tsvector('simple', hayag_unaccent(full_name || ' ' || sort_name || ' ' || hayag_join(aliases)))`),
  },
  (t) => [
    index('people_search_idx').using('gin', t.search),
    index('people_trgm_idx').using('gin', sql`hayag_unaccent(${t.fullName}) gin_trgm_ops`),
    index('people_sort_idx').on(t.sortName),
  ],
);

export const terms = pgTable(
  'terms',
  {
    id: id(),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    officeId: uuid('office_id')
      .notNull()
      .references(() => offices.id),
    jurisdictionId: uuid('jurisdiction_id').references(() => jurisdictions.id),
    district: text('district'),
    party: text('party'),
    startedOn: date('started_on', { mode: 'string' }),
    endedOn: date('ended_on', { mode: 'string' }),
    endReason: text('end_reason'),
    isCurrent: boolean('is_current').notNull().default(false),
    note: text('note'),
    /** The official certificate of candidacy cited by the roster, when it gives one. */
    cocUrl: text('coc_url'),
    ...publishable(),
  },
  (t) => [
    index('terms_person_idx').on(t.personId),
    index('terms_office_idx').on(t.officeId, t.isCurrent),
    index('terms_jurisdiction_idx').on(t.jurisdictionId),
    uniqueIndex('terms_identity_key')
      .on(t.personId, t.officeId, t.startedOn)
      .where(sql`started_on is not null`),
  ],
);

export const citizenshipRecords = pgTable(
  'citizenship_records',
  {
    id: id(),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    finding: citizenshipEnum('finding').notNull(),
    country: text('country'),
    statement: text('statement').notNull(),
    officeSought: text('office_sought'),
    decidedOn: date('decided_on', { mode: 'string' }),
    legalEffect: text('legal_effect').notNull(),
    limits: text('limits').notNull(),
    evidence: evidenceEnum('evidence').notNull(),
    ...publishable(),
  },
  (t) => [index('citizenship_person_idx').on(t.personId), index('citizenship_state_idx').on(t.state)],
);

export const disclosures = pgTable(
  'disclosures',
  {
    id: id(),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    asOf: date('as_of', { mode: 'string' }).notNull(),
    totalAssets: money('total_assets'),
    totalLiabilities: money('total_liabilities'),
    netWorth: money('net_worth').notNull(),
    isJoint: boolean('is_joint').notNull().default(false),
    interests: text('interests')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    note: text('note'),
    /** Set by validation when the figures disagree with each other. Never edited by hand. */
    checks: jsonb('checks').$type<{ code: string; message: string }[]>().notNull().default([]),
    evidence: evidenceEnum('evidence').notNull(),
    ...publishable(),
  },
  (t) => [uniqueIndex('disclosures_person_asof_key').on(t.personId, t.asOf)],
);

/* ------------------------------------------- Organizations & relationships */

export const organizations = pgTable(
  'organizations',
  {
    id: id(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    kind: orgKindEnum('kind').notNull(),
    aliases: text('aliases')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Contractor license number, the reliable key into the contracts data. */
    contractorKey: text('contractor_key'),
    note: text('note'),
    ...publishable(),
  },
  (t) => [index('organizations_contractor_idx').on(t.contractorKey)],
);

export const relationships = pgTable(
  'relationships',
  {
    id: id(),
    subjectType: recordTypeEnum('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    objectType: recordTypeEnum('object_type').notNull(),
    objectId: uuid('object_id').notNull(),
    kind: relationshipKindEnum('kind').notNull(),
    basis: relationshipBasisEnum('basis').notNull(),
    statement: text('statement').notNull(),
    startedOn: date('started_on', { mode: 'string' }),
    endedOn: date('ended_on', { mode: 'string' }),
    evidence: evidenceEnum('evidence').notNull(),
    ...publishable(),
  },
  (t) => [
    index('relationships_subject_idx').on(t.subjectType, t.subjectId),
    index('relationships_object_idx').on(t.objectType, t.objectId),
    uniqueIndex('relationships_identity_key').on(t.subjectId, t.objectId, t.kind),
  ],
);

/* -------------------------------------------------------------- Legal cases */

export const cases = pgTable(
  'cases',
  {
    id: id(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    docketNo: text('docket_no'),
    forum: text('forum').notNull(),
    type: caseTypeEnum('type').notNull(),
    stage: caseStageEnum('stage').notNull(),
    stageAsOf: date('stage_as_of', { mode: 'string' }).notNull(),
    summary: text('summary').notNull(),
    /** What the record does not establish. Shown beside the summary, never hidden. */
    limits: text('limits').notNull(),
    amount: money('amount'),
    amountNote: text('amount_note'),
    evidence: evidenceEnum('evidence').notNull(),
    isInternational: boolean('is_international').notNull().default(false),
    ...publishable(),
    search: tsvector('search').generatedAlwaysAs(
      sql`setweight(to_tsvector('english', hayag_unaccent(coalesce(title,'') || ' ' || coalesce(docket_no,''))), 'A') || setweight(to_tsvector('english', hayag_unaccent(coalesce(summary,''))), 'B')`,
    ),
  },
  (t) => [index('cases_search_idx').using('gin', t.search), index('cases_stage_idx').on(t.stage)],
);

export const caseParties = pgTable(
  'case_parties',
  {
    id: id(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    personId: uuid('person_id').references(() => people.id),
    organizationId: uuid('organization_id').references(() => organizations.id),
    role: text('role', {
      enum: ['accused', 'respondent', 'petitioner', 'complainant', 'named'],
    }).notNull(),
    stage: caseStageEnum('stage').notNull(),
    note: text('note'),
  },
  (t) => [index('case_parties_case_idx').on(t.caseId), index('case_parties_person_idx').on(t.personId)],
);

export const caseEvents = pgTable(
  'case_events',
  {
    id: id(),
    caseId: uuid('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
    /** When only the month or year is documented, say so instead of inventing a day. */
    precision: text('precision', { enum: ['day', 'month', 'year'] })
      .notNull()
      .default('day'),
    kind: caseEventKindEnum('kind').notNull(),
    stageAfter: caseStageEnum('stage_after'),
    title: text('title').notNull(),
    detail: text('detail'),
    evidence: evidenceEnum('evidence').notNull(),
    ...publishable(),
  },
  (t) => [index('case_events_case_idx').on(t.caseId, t.occurredOn)],
);

/* ---------------------------------------------------------------- Citations */

export const citations = pgTable(
  'citations',
  {
    id: id(),
    recordType: recordTypeEnum('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id),
    support: citationSupportEnum('support').notNull().default('supports'),
    locator: text('locator'),
    /** Verbatim words from the document. Checked by software against the stored text. */
    quote: text('quote'),
    quoteFound: boolean('quote_found'),
    quoteCheckedAt: at('quote_checked_at'),
    createdAt: createdAt(),
  },
  (t) => [index('citations_record_idx').on(t.recordType, t.recordId), index('citations_document_idx').on(t.documentId)],
);

/* ------------------------------------------------------- Review & versioning */

export type ProposedCitation = { documentId: string; support: 'supports' | 'contradicts' | 'context'; locator: string | null; quote: string | null };
export type ProposedParty = { personId: string | null; organizationId: string | null; role: string; stage: string; note: string | null };
export type Proposal = { values: Record<string, unknown>; citations: ProposedCitation[]; parties?: ProposedParty[] };

export const reviewItems = pgTable(
  'review_items',
  {
    id: id(),
    recordType: recordTypeEnum('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    isSensitive: boolean('is_sensitive').notNull(),
    state: reviewStateEnum('state').notNull().default('open'),
    reason: text('reason').notNull(),
    /** A change to a published record. It is kept here and applied only when the review is approved. */
    proposal: jsonb('proposal').$type<Proposal>(),
    submittedBy: uuid('submitted_by').references(() => users.id),
    openedAt: at('opened_at').notNull().defaultNow(),
    closedAt: at('closed_at'),
  },
  (t) => [
    index('review_items_state_idx').on(t.state, t.openedAt),
    uniqueIndex('review_items_open_key')
      .on(t.recordType, t.recordId)
      .where(sql`state = 'open'`),
  ],
);

/** Append-only. */
export const reviewDecisions = pgTable(
  'review_decisions',
  {
    id: id(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => reviewItems.id),
    step: reviewStepEnum('step').notNull(),
    decision: reviewDecisionEnum('decision').notNull(),
    reviewerId: uuid('reviewer_id')
      .notNull()
      .references(() => users.id),
    note: text('note'),
    decidedAt: at('decided_at').notNull().defaultNow(),
  },
  (t) => [index('review_decisions_item_idx').on(t.itemId)],
);

/** Append-only snapshots of a record each time it changes. */
export const recordVersions = pgTable(
  'record_versions',
  {
    id: id(),
    recordType: recordTypeEnum('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    version: integer('version').notNull(),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    changeNote: text('change_note').notNull(),
    changedBy: uuid('changed_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('record_versions_key').on(t.recordType, t.recordId, t.version)],
);

/** Append-only and hash-chained by a trigger, so later tampering is detectable. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    at: at('at').notNull().defaultNow(),
    actorId: uuid('actor_id'),
    actorLabel: text('actor_label').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    prevHash: text('prev_hash'),
    hash: text('hash'),
  },
  (t) => [index('audit_target_idx').on(t.targetType, t.targetId), index('audit_at_idx').on(t.at)],
);

/* ----------------------------------------------------------------- Datasets */

export const datasets = pgTable('datasets', {
  id: id(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => sources.id),
  url: text('url'),
  target: datasetTargetEnum('target').notNull().default('generic'),
  license: text('license').notNull(),
  population: text('population').notNull(),
  limitations: text('limitations').notNull(),
  isPublic: boolean('is_public').notNull().default(false),
  createdAt: createdAt(),
});

export type ColumnProfile = {
  name: string;
  key: string;
  type: 'integer' | 'decimal' | 'date' | 'boolean' | 'text' | 'empty';
  role: string | null;
  filled: number;
  missing: number;
  distinct: number | null;
  min: string | null;
  max: string | null;
  samples: string[];
};
export type QualityIssue = {
  code: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
  rows: number;
};

/** One received file. The bytes are kept unchanged under `storageKey`. */
export const datasetVersions = pgTable(
  'dataset_versions',
  {
    id: id(),
    datasetId: uuid('dataset_id')
      .notNull()
      .references(() => datasets.id),
    version: integer('version').notNull(),
    sha256: text('sha256').notNull(),
    byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
    format: text('format').notNull(),
    storageKey: text('storage_key').notNull(),
    originalName: text('original_name').notNull(),
    retrievedFrom: text('retrieved_from').notNull(),
    retrievedAt: at('retrieved_at').notNull(),
    state: datasetStateEnum('state').notNull().default('received'),
    rowCount: integer('row_count'),
    columns: jsonb('columns').$type<ColumnProfile[]>().notNull().default([]),
    quality: jsonb('quality').$type<QualityIssue[]>().notNull().default([]),
    error: text('error'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('dataset_versions_no_key').on(t.datasetId, t.version), uniqueIndex('dataset_versions_sha_key').on(t.datasetId, t.sha256)],
);

/** Lineage: what was done to the file, in order, with row counts before and after. */
export const datasetSteps = pgTable(
  'dataset_steps',
  {
    id: id(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => datasetVersions.id, { onDelete: 'cascade' }),
    step: smallint('step').notNull(),
    name: text('name').notNull(),
    detail: text('detail').notNull(),
    rowsIn: integer('rows_in'),
    rowsOut: integer('rows_out'),
    at: at('at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('dataset_steps_key').on(t.versionId, t.step)],
);

export const datasetRows = pgTable(
  'dataset_rows',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => datasetVersions.id, { onDelete: 'cascade' }),
    rowNumber: integer('row_number').notNull(),
    rowHash: text('row_hash').notNull(),
    data: jsonb('data').$type<Record<string, string | number | boolean | null>>().notNull(),
  },
  (t) => [uniqueIndex('dataset_rows_key').on(t.versionId, t.rowNumber), index('dataset_rows_hash_idx').on(t.versionId, t.rowHash)],
);

export const contracts = pgTable(
  'contracts',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => datasetVersions.id, { onDelete: 'cascade' }),
    rowNumber: integer('row_number').notNull(),
    contractNo: text('contract_no').notNull(),
    description: text('description').notNull(),
    /** As printed in the source. */
    category: text('category'),
    /** One of a short list of work types, derived from `category` by a documented rule. */
    workType: text('work_type').notNull(),
    status: text('status'),
    budget: money('budget'),
    amountPaid: money('amount_paid'),
    progress: doublePrecision('progress'),
    office: text('office'),
    region: text('region'),
    regionCode: text('region_code'),
    contractorRaw: text('contractor_raw'),
    startedOn: date('started_on', { mode: 'string' }),
    completedOn: date('completed_on', { mode: 'string' }),
    year: smallint('year'),
    program: text('program'),
    fundSource: text('fund_source'),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    flags: text('flags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    search: tsvector('search').generatedAlwaysAs(sql`to_tsvector('simple', contract_no || ' ' || description || ' ' || coalesce(contractor_raw,''))`),
  },
  (t) => [
    uniqueIndex('contracts_version_no_key').on(t.versionId, t.contractNo),
    index('contracts_region_year_idx').on(t.versionId, t.regionCode, t.year),
    index('contracts_work_type_idx').on(t.versionId, t.workType),
    index('contracts_budget_idx').on(t.versionId, t.budget.desc().nullsLast()),
    index('contracts_search_idx').using('gin', t.search),
  ],
);

/** Joint ventures name several contractors, so a contract can appear under each of them. */
export const contractContractors = pgTable(
  'contract_contractors',
  {
    contractId: bigint('contract_id', { mode: 'number' })
      .notNull()
      .references(() => contracts.id, { onDelete: 'cascade' }),
    contractorKey: text('contractor_key').notNull(),
    share: smallint('share').notNull(),
  },
  (t) => [primaryKey({ columns: [t.contractId, t.contractorKey] }), index('contract_contractors_key_idx').on(t.contractorKey)],
);

export const contractors = pgTable(
  'contractors',
  {
    /** `lic:15906` when the source gives a license number, otherwise `name:…`. */
    key: text('key').primaryKey(),
    name: text('name').notNull(),
    formerName: text('former_name'),
    licenseNo: text('license_no'),
    /** The word the source prints beside the license, such as REVOKED. */
    licenseFlag: text('license_flag'),
    nameVariants: text('name_variants')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    contractCount: integer('contract_count').notNull().default(0),
    soloValue: money('solo_value').notNull().default('0'),
    jointValue: money('joint_value').notNull().default('0'),
    firstYear: smallint('first_year'),
    lastYear: smallint('last_year'),
  },
  (t) => [index('contractors_count_idx').on(t.contractCount), index('contractors_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`)],
);

/** Pre-aggregated on load so charts do not scan 248k rows per visit. */
export const contractStats = pgTable(
  'contract_stats',
  {
    versionId: uuid('version_id')
      .notNull()
      .references(() => datasetVersions.id, { onDelete: 'cascade' }),
    regionCode: text('region_code').notNull(),
    year: smallint('year').notNull(),
    workType: text('work_type').notNull(),
    status: text('status').notNull(),
    contracts: integer('contracts').notNull(),
    withBudget: integer('with_budget').notNull(),
    budget: money('budget').notNull(),
  },
  (t) => [primaryKey({ columns: [t.versionId, t.regionCode, t.year, t.workType, t.status] })],
);

/* --------------------------------------------------------- Entity matching */

export const matchCandidates = pgTable(
  'match_candidates',
  {
    id: id(),
    leftType: recordTypeEnum('left_type').notNull(),
    leftId: uuid('left_id').notNull(),
    leftLabel: text('left_label').notNull(),
    rightType: text('right_type').notNull(),
    rightKey: text('right_key').notNull(),
    rightLabel: text('right_label').notNull(),
    score: doublePrecision('score').notNull(),
    reasons: text('reasons').array().notNull(),
    state: text('state', { enum: ['open', 'confirmed', 'rejected'] })
      .notNull()
      .default('open'),
    decidedBy: uuid('decided_by'),
    decidedAt: at('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('match_candidates_key').on(t.leftId, t.rightKey)],
);

/* --------------------------------------------------------------- Background */

export const jobs = pgTable(
  'jobs',
  {
    id: id(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    state: jobStateEnum('state').notNull().default('queued'),
    attempts: smallint('attempts').notNull().default(0),
    maxAttempts: smallint('max_attempts').notNull().default(3),
    runAfter: at('run_after').notNull().defaultNow(),
    lockedAt: at('locked_at'),
    lockedBy: text('locked_by'),
    lastError: text('last_error'),
    result: jsonb('result').$type<Record<string, unknown>>(),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    finishedAt: at('finished_at'),
  },
  (t) => [index('jobs_queue_idx').on(t.state, t.runAfter)],
);

export const schedules = pgTable('schedules', {
  id: id(),
  kind: text('kind').notNull().unique(),
  label: text('label').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  everyHours: integer('every_hours').notNull(),
  nextRunAt: at('next_run_at').notNull(),
  lastRunAt: at('last_run_at'),
  isEnabled: boolean('is_enabled').notNull().default(true),
});

/* --------------------------------------------------- Public submissions */

export const submissions = pgTable(
  'submissions',
  {
    id: id(),
    trackingCode: text('tracking_code').notNull().unique(),
    kind: submissionKindEnum('kind').notNull(),
    recordType: recordTypeEnum('record_type'),
    recordId: uuid('record_id'),
    recordLabel: text('record_label'),
    message: text('message').notNull(),
    evidenceUrl: text('evidence_url'),
    contactName: text('contact_name'),
    contactEmail: text('contact_email'),
    state: submissionStateEnum('state').notNull().default('received'),
    response: text('response'),
    handledBy: uuid('handled_by'),
    handledAt: at('handled_at'),
    createdAt: createdAt(),
  },
  (t) => [index('submissions_state_idx').on(t.state, t.createdAt)],
);

/* ---------------------------------------------------------------- Workspace */

export const collections = pgTable(
  'collections',
  {
    id: id(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    question: text('question'),
    notes: text('notes').notNull().default(''),
    visibility: text('visibility', { enum: ['private', 'team'] })
      .notNull()
      .default('private'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('collections_owner_idx').on(t.ownerId)],
);

export const collectionItems = pgTable(
  'collection_items',
  {
    id: id(),
    collectionId: uuid('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    recordType: recordTypeEnum('record_type').notNull(),
    recordId: uuid('record_id').notNull(),
    note: text('note').notNull().default(''),
    /** Version of the record when it was saved, so later changes can be pointed out. */
    seenVersion: integer('seen_version').notNull().default(0),
    addedAt: at('added_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('collection_items_key').on(t.collectionId, t.recordType, t.recordId)],
);

export const timelineEntries = pgTable(
  'timeline_entries',
  {
    id: id(),
    collectionId: uuid('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
    title: text('title').notNull(),
    documentId: uuid('document_id').references(() => documents.id),
    createdAt: createdAt(),
  },
  (t) => [index('timeline_entries_collection_idx').on(t.collectionId, t.occurredOn)],
);
