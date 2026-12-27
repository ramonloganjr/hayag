import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { env } from '../../lib/env.ts';
import { AppError } from '../errors.ts';

/**
 * Reads public web pages the way a polite reader should: identifies itself,
 * waits between requests to one host, and stops when a site says no.
 * It never disguises itself or retries around a refusal.
 */
export type Fetched = {
  url: string;
  status: number;
  ok: boolean;
  /** The site answered but refuses automated readers. */
  refused: boolean;
  bytes: Uint8Array;
  contentType: string;
  latencyMs: number;
  /** How long the site asked us to wait before the next request, in milliseconds. */
  retryAfterMs: number;
};

const MAX_BYTES = 200 * 1024 * 1024;
const GAP_MS = 1100;
const lastHit = new Map<string, number>();

/** Every address range that is not the public internet, including IPv4 addresses wrapped in IPv6. */
const internal = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  internal.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  internal.addSubnet(net, bits, 'ipv6');
const isPrivate = (ip: string) => internal.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

/** Staff can type any address, so refuse ones that point inside our own network. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError(422, 'Enter a full web address that starts with https://.');
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new AppError(422, 'Only public http and https addresses can be read.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(host)
    ? [host]
    : await lookup(host, { all: true }).then(
        (r) => r.map((x) => x.address),
        () => [],
      );
  if (ips.length === 0) throw new AppError(422, `${host} could not be found.`);
  if (ips.some(isPrivate)) throw new AppError(422, 'That address is not on the public internet.');
  return url;
}

const REFUSAL_TEXT =
  /web page blocked|access denied|attention required|request (?:has been )?blocked|enable cookies on your browser|security service to protect itself|checking your browser|just a moment/i;

/** Reads a Retry-After header, which holds either seconds or a date. */
export function waitAsked(header: string | null, now = Date.now()): number {
  if (!header) return 0;
  const ms = /^\d+$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : 0;
}

export async function politeFetch(raw: string, opts: { timeoutMs?: number; maxBytes?: number } = {}): Promise<Fetched> {
  let url = await assertPublicUrl(raw);
  const started = Date.now();
  const max = opts.maxBytes ?? MAX_BYTES;

  for (let hop = 0; hop < 6; hop++) {
    const wait = (lastHit.get(url.host) ?? 0) + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastHit.set(url.host, Date.now());

    const ask = () =>
      fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(opts.timeoutMs ?? 45_000),
        headers: { 'User-Agent': env().INGEST_USER_AGENT, Accept: '*/*' },
      });
    // A dropped connection gets one more try. An answer, even a refusal, does not.
    const res = await ask().catch(async () => {
      await new Promise((r) => setTimeout(r, 3000));
      return ask();
    });
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) {
      await res.body?.cancel();
      // Check every hop: a public page may redirect to a private address.
      url = await assertPublicUrl(new URL(next, url).href);
      continue;
    }
    if (Number(res.headers.get('content-length') ?? 0) > max) {
      await res.body?.cancel();
      throw new AppError(413, 'That file is larger than this service accepts.');
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      size += chunk.byteLength;
      if (size > max) throw new AppError(413, 'That file is larger than this service accepts.');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const contentType = res.headers.get('content-type') ?? '';
    const head = /html|text/i.test(contentType) && size < 60_000 ? bytes.toString('latin1') : '';
    const refused = [401, 403, 429, 451].includes(res.status) || REFUSAL_TEXT.test(head);
    return {
      url: url.href,
      status: res.status,
      ok: res.ok && !refused,
      refused,
      bytes,
      contentType,
      latencyMs: Date.now() - started,
      retryAfterMs: waitAsked(res.headers.get('retry-after')),
    };
  }
  throw new AppError(422, 'That address redirects too many times.');
}
