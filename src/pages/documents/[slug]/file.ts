import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getFile } from '../../../lib/storage.ts';
import { AppError } from '../../../server/errors.ts';
import { intParam, readQuery } from '../../../server/http.ts';
import { documentBySlug, isReadable } from '../../../server/queries/documents.ts';
import { sendFile } from '../../../server/files.ts';

/** The stored original, byte for byte. Only for documents we have the right to hand out. */
export const GET: APIRoute = async ({ params, locals, url }) => {
  const found = await documentBySlug(params['slug']!, locals.viewer);
  const { v } = readQuery(url, z.object({ v: intParam }));
  const version = found?.versions.find((x) => (v ? x.version === v : true));
  if (!found || !version?.storageKey || !isReadable(found.document)) throw new AppError(404, 'That file is not available here.');
  return sendFile(await getFile(version.storageKey), version.mime, `${found.document.slug}-v${version.version}`);
};
