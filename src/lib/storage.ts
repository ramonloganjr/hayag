import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from './env.ts';
import { sha256 } from './text.ts';

/**
 * Content-addressed file store. The key is the file's own hash, so a stored
 * original can never be silently replaced by different bytes.
 */
const root = () => path.resolve(env().STORAGE_DIR);

const KEY = /^[a-f0-9]{2}\/[a-f0-9]{64}$/;
const locate = (key: string) => {
  if (!KEY.test(key)) throw new Error('Invalid storage key');
  return path.join(root(), key);
};

export async function putFile(bytes: Uint8Array): Promise<{ key: string; sha256: string; byteSize: number }> {
  const hash = sha256(bytes);
  const key = `${hash.slice(0, 2)}/${hash}`;
  const target = locate(key);
  const exists = await stat(target).then(
    () => true,
    () => false,
  );
  if (!exists) {
    await mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.tmp`;
    await writeFile(temp, bytes);
    await rename(temp, target);
  }
  return { key, sha256: hash, byteSize: bytes.byteLength };
}

export async function getFile(key: string): Promise<Buffer> {
  const bytes = await readFile(locate(key));
  if (sha256(bytes) !== key.slice(3)) throw new Error(`Stored file ${key} does not match its hash`);
  return bytes;
}

export const streamFile = (key: string) => createReadStream(locate(key));
export const pathOf = (key: string) => locate(key);
