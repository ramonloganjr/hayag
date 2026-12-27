/** File name endings for the types we store. Anything else is sent as plain bytes. */
const EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'text/html': 'html',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/json': 'json',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/tiff': 'tif',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel': 'xls',
};

/**
 * Sends a stored file as a download. Stored pages come from other sites, so they
 * are never rendered on our own address, where their scripts could run as ours.
 */
export function sendFile(bytes: Uint8Array, mime: string, name: string, ext = EXT[mime] ?? 'bin') {
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': mime.startsWith('text/') ? `${mime}; charset=utf-8` : mime,
      'content-length': String(bytes.byteLength),
      'content-disposition': `attachment; filename="${name.replace(/[^\w.-]+/g, '-')}.${ext}"`,
      'content-security-policy': "sandbox; default-src 'none'",
      'x-robots-tag': 'noindex',
    },
  });
}
