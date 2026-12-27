/** Staff roles and what each may do. Permission checks run on the server only. */

export const ROLE = {
  super_admin: 'Super administrator',
  research_admin: 'Research administrator',
  research_analyst: 'Research analyst',
  legal_reviewer: 'Legal reviewer',
  data_verifier: 'Data verifier',
  editor: 'Editor',
  contributor: 'Public contributor',
} as const;
export type Role = keyof typeof ROLE;
export const ROLE_KEYS = Object.keys(ROLE) as [Role, ...Role[]];

export type Permission =
  | 'workspace.use'
  | 'staff.view'
  | 'records.edit'
  | 'review.source_check'
  | 'review.legal'
  | 'review.editorial'
  | 'datasets.import'
  | 'sources.manage'
  | 'jobs.run'
  | 'submissions.handle'
  | 'audit.view'
  | 'users.manage';

const GRANTS: Record<Role, readonly Permission[]> = {
  super_admin: [
    'workspace.use',
    'staff.view',
    'records.edit',
    'review.source_check',
    'review.legal',
    'review.editorial',
    'datasets.import',
    'sources.manage',
    'jobs.run',
    'submissions.handle',
    'audit.view',
    'users.manage',
  ],
  research_admin: [
    'workspace.use',
    'staff.view',
    'records.edit',
    'review.source_check',
    'datasets.import',
    'sources.manage',
    'jobs.run',
    'submissions.handle',
    'audit.view',
  ],
  research_analyst: ['workspace.use', 'staff.view', 'records.edit', 'datasets.import'],
  legal_reviewer: ['workspace.use', 'staff.view', 'review.legal', 'submissions.handle'],
  data_verifier: ['workspace.use', 'staff.view', 'review.source_check'],
  editor: ['workspace.use', 'staff.view', 'review.editorial', 'submissions.handle', 'records.edit'],
  contributor: ['workspace.use'],
};

export const can = (role: Role | null | undefined, permission: Permission): boolean => (role ? GRANTS[role].includes(permission) : false);

/** The three sign-offs a record can need, and who may give each one. */
export const REVIEW_STEP = {
  source_check: {
    label: 'Source check',
    attest: 'I opened each cited source and it says what this record says.',
    permission: 'review.source_check',
  },
  legal_review: {
    label: 'Legal review',
    attest: 'The wording states only what is documented, respects the presumption of innocence, and exposes no private identification data.',
    permission: 'review.legal',
  },
  editorial_approval: {
    label: 'Editorial approval',
    attest: 'This record is fair, clear and in the public interest. Publish it.',
    permission: 'review.editorial',
  },
} as const satisfies Record<string, { label: string; attest: string; permission: Permission }>;
export type ReviewStep = keyof typeof REVIEW_STEP;
export const REVIEW_STEP_KEYS = Object.keys(REVIEW_STEP) as [ReviewStep, ...ReviewStep[]];

export const stepsFor = (sensitive: boolean): ReviewStep[] =>
  sensitive ? ['source_check', 'legal_review', 'editorial_approval'] : ['source_check', 'editorial_approval'];
