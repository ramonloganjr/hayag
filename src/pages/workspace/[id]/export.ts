import type { APIRoute } from 'astro';
import { slugify } from '../../../lib/text.ts';
import { asBibtex, asRis, asText, type Reference } from '../../../server/bibliography.ts';
import { AppError } from '../../../server/errors.ts';
import { sendFile } from '../../../server/files.ts';
import { requireUser } from '../../../server/http.ts';
import { documentsOf, getCollection, itemsOf } from '../../../server/workspace.ts';

const FORMATS = {
  txt: { write: asText, mime: 'text/plain', join: '\n\n' },
  bib: { write: asBibtex, mime: 'application/x-bibtex', join: '\n\n' },
  ris: { write: asRis, mime: 'application/x-research-info-systems', join: '\r\n\r\n' },
} as const;

export const GET: APIRoute = async (ctx) => {
  const user = requireUser(ctx.locals, 'workspace.use');
  const c = await getCollection(ctx.params.id!, user);
  const format = ctx.url.searchParams.get('format') ?? 'txt';
  if (!Object.hasOwn(FORMATS, format)) throw new AppError(404, 'Choose txt, bib or ris.');
  const f = FORMATS[format as keyof typeof FORMATS];
  const { items } = await itemsOf(c.id, ctx.locals.viewer);
  const refs: Reference[] = (await documentsOf(items, ctx.locals.viewer)).map(({ document: d, source }) => ({ ...d, publisher: source.organization }));
  return sendFile(new TextEncoder().encode(`${refs.map(f.write).join(f.join)}\n`), f.mime, `sources-${slugify(c.title)}`, format);
};
