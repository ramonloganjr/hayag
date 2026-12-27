import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { collapse } from '../../lib/text.ts';

const run = promisify(execFile);
const require = createRequire(import.meta.url);

export type Extraction = { text: string | null; extractor: string; pageCount: number | null; mime: string; title: string | null };

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  sect: '§',
  eacute: 'é',
  aacute: 'á',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  para: '¶',
  middot: '·',
  bull: '•',
};

const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const n = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
    }
    return ENTITIES[e] ?? all;
  });

/** Older Philippine legal sites are often windows-1252 without saying so. */
export function decodeBytes(bytes: Uint8Array, contentType = ''): string {
  const head = Buffer.from(bytes.subarray(0, 4096)).toString('latin1');
  const declared = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  if (declared && !/utf-?8/i.test(declared)) {
    try {
      return new TextDecoder(declared).decode(bytes);
    } catch {
      /* unknown label: fall through */
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<(br|hr)\b[^>]*>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|table|section|article)>/gi, '\n\n')
      .replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .split(/\n{2,}/)
    .map(collapse)
    .filter(Boolean)
    .join('\n\n');
}

const sniff = (b: Uint8Array): string | null => {
  const head = Buffer.from(b.subarray(0, 8));
  if (head.toString('latin1').startsWith('%PDF')) return 'application/pdf';
  if (head[0] === 0x89 && head[1] === 0x50) return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8) return 'image/jpeg';
  if (head.toString('latin1', 0, 4) === 'II*\0' || head.toString('latin1', 0, 4) === 'MM\0*') return 'image/tiff';
  return null;
};

async function ocr(images: string[]): Promise<string[]> {
  const { createWorker } = await import('tesseract.js');
  const data = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0');
  const worker = await createWorker('eng', 1, { langPath: data, gzip: true, cacheMethod: 'none' });
  try {
    const pages: string[] = [];
    for (const image of images) pages.push((await worker.recognize(image)).data.text);
    return pages;
  } finally {
    await worker.terminate();
  }
}

/** Renders pages with poppler and reads them with Tesseract. Slow, so only for scans. */
async function ocrPdf(bytes: Uint8Array, maxPages = 60): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hayag-ocr-'));
  try {
    const file = path.join(dir, 'in.pdf');
    await writeFile(file, bytes);
    await run('pdftoppm', ['-r', '200', '-l', String(maxPages), '-gray', '-png', file, path.join(dir, 'p')], {
      timeout: 300_000,
    });
    const images = (await readdir(dir)).filter((f) => f.endsWith('.png')).sort();
    return (await ocr(images.map((f) => path.join(dir, f)))).join('\n\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function extract(bytes: Uint8Array, contentType: string): Promise<Extraction> {
  const mime = sniff(bytes) ?? (contentType.split(';')[0]?.trim().toLowerCase() || 'application/octet-stream');

  if (mime === 'application/pdf') {
    const { extractText, getDocumentProxy, getMeta } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    const title = (await getMeta(pdf).catch(() => null))?.info?.['Title'];
    const body = text.join('\n\n').trim();
    const base = { mime, pageCount: totalPages, title: typeof title === 'string' && title ? title : null };
    // Fewer than 40 characters a page means the PDF is pictures of text.
    if (body.length / Math.max(totalPages, 1) >= 40) return { ...base, text: body, extractor: 'pdf-text' };
    try {
      return { ...base, text: (await ocrPdf(bytes)).trim() || null, extractor: 'ocr-tesseract' };
    } catch {
      return { ...base, text: body || null, extractor: 'pdf-text-incomplete' };
    }
  }
  if (mime.startsWith('image/')) {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'hayag-ocr-'));
    try {
      const file = path.join(dir, 'in');
      await writeFile(file, bytes);
      const [text = ''] = await ocr([file]);
      return { text: text.trim() || null, extractor: 'ocr-tesseract', pageCount: 1, mime, title: null };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  if (mime === 'text/html' || mime === 'application/xhtml+xml') {
    const html = decodeBytes(bytes, contentType);
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
    return {
      text: htmlToText(html),
      extractor: 'html-text',
      pageCount: null,
      mime,
      title: title ? collapse(decodeEntities(title)) : null,
    };
  }
  if (/^text\/|json|xml|csv/.test(mime)) return { text: decodeBytes(bytes, contentType), extractor: 'plain-text', pageCount: null, mime, title: null };
  return { text: null, extractor: 'none', pageCount: null, mime, title: null };
}
