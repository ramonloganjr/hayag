/** Shared paging. Offsets are capped so a crafted page number cannot force a huge scan. */
export type Paged<T> = { rows: T[]; total: number; page: number; per: number; pages: number };

export const PER_PAGE = 25;
export const MAX_PER_PAGE = 100;
const MAX_PAGE = 400;

export function paging(page: number | undefined, per: number | undefined) {
  const p = Math.min(Math.max(Math.trunc(page || 1), 1), MAX_PAGE);
  const n = Math.min(Math.max(Math.trunc(per || PER_PAGE), 1), MAX_PER_PAGE);
  return { page: p, per: n, limit: n, offset: (p - 1) * n };
}

export const paged = <T>(rows: T[], total: number, p: { page: number; per: number }): Paged<T> => ({
  rows,
  total,
  page: p.page,
  per: p.per,
  pages: Math.max(1, Math.min(MAX_PAGE, Math.ceil(total / p.per))),
});

/** Escapes LIKE wildcards in text a visitor typed. */
export const likeSafe = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
