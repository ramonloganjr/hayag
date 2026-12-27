import type { APIRoute } from 'astro';
import { z } from 'zod';
import { can } from '../../../domain/roles.ts';
import { getFile } from '../../../lib/storage.ts';
import { AppError } from '../../../server/errors.ts';
import { sendFile } from '../../../server/files.ts';
import { intParam, readQuery } from '../../../server/http.ts';
import { versionsOf } from '../../../server/ingest/datasets.ts';
import { datasetBySlug } from '../../../server/queries/datasets.ts';

export const GET: APIRoute = async ({ params, locals, url }) => {
  const found = await datasetBySlug(params['slug']!, can(locals.user?.role, 'staff.view'));
  const { v } = readQuery(url, z.object({ v: intParam }));
  const version = found && (await versionsOf(found.dataset.id)).find((x) => (v ? x.version === v : x.state === 'loaded'));
  if (!found || !version) throw new AppError(404, 'That file is not available here.');
  return sendFile(await getFile(version.storageKey), 'application/octet-stream', `${found.dataset.slug}-v${version.version}`, version.format);
};
