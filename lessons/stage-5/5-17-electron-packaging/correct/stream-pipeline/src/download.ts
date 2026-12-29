import { createHash } from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReleaseFile } from './manifest.ts';
import { UpdateError } from './update-error.ts';

export interface DownloadOptions {
  directory: string;
  onProgress?: (received: number, total: number) => void;
  idleMs?: number;
  totalMs?: number;
}

export async function verifyPackage(path: string, file: ReleaseFile): Promise<void> {
  const content = await fs.readFile(path).catch(() => Buffer.alloc(0));
  if (digest(content) !== file.sha256) throw new UpdateError('corrupt');
}

const digest = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');

/** 用流水线写：数大小、算摘要、写文件各是一段 */
export async function downloadPackage(file: ReleaseFile, options: DownloadOptions) {
  const target = join(options.directory, `TravelPolicyDesk-${file.sha256.slice(0, 16)}.zip`);
  try {
    await verifyPackage(target, file);
    return target;
  } catch {
    await fs.rm(target, { force: true });
  }

  await fs.mkdir(options.directory, { recursive: true });
  const work = await fs.mkdtemp(join(options.directory, 'download-'));
  try {
    const partial = join(work, 'package.zip');
    await receive(file, partial, options);
    await verifyPackage(partial, file);
    await fs.rename(partial, target);
    return target;
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

async function receive(file: ReleaseFile, path: string, options: DownloadOptions) {
  const { idleMs = 20_000, totalMs = 600_000, onProgress } = options;
  const idle = new AbortController();
  let timer = setTimeout(() => idle.abort(), idleMs);
  const signal = AbortSignal.any([idle.signal, AbortSignal.timeout(totalMs)]);
  let received = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      clearTimeout(timer);
      timer = setTimeout(() => idle.abort(), idleMs);
      received += chunk.length;
      if (received > file.size) return done(new UpdateError('too_large'));
      onProgress?.(received, file.size);
      done(null, chunk);
    },
  });
  try {
    const response = await fetch(file.url, { signal });
    if (response.status !== 200 || !response.body) throw new UpdateError('network');
    await pipeline(response.body, counter, createWriteStream(path), { signal });
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    throw new UpdateError(signal.aborted ? 'stalled' : 'network', { cause: error });
  } finally {
    clearTimeout(timer);
  }
  if (received !== file.size) throw new UpdateError('network');
}
