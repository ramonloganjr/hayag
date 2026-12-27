import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getFile } from '../../../../lib/storage.ts';
import { AppError } from '../../../../server/errors.ts';
import { sendFile } from '../../../../server/files.ts';
import { intParam, readQuery, requireUser } from '../../../../server/http.ts';
import { copiesOf } from '../../../../server/manage.ts';

/** Any stored copy, including restricted ones that only staff may open. */
export const GET: APIRoute = async ({ params, locals, url }) => {
  requireUser(locals, 'staff.view');
  if (!z.uuid().safeParse(params['id']).success) throw new AppError(404, 'That document does not exist.');
  const { doc, versions } = await copiesOf(params['id']!);
  const { v } = readQuery(url, z.object({ v: intParam }));
  const version = versions.find((x) => (v ? x.version === v : true));
  if (!version?.storageKey) throw new AppError(404, 'We hold no file for this version.');
  return sendFile(await getFile(version.storageKey), version.mime, `${doc.slug}-v${version.version}`);
};
