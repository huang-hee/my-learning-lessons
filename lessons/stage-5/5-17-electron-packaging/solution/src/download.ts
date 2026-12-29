// #region imports
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { ReleaseFile } from './manifest.ts';
import { UpdateError } from './update-error.ts';
// #endregion imports

export interface DownloadOptions {
  /** 包存到哪个目录 */
  directory: string;
  onProgress?: (received: number, total: number) => void;
  /** 多久没有新数据就放弃 */
  idleMs?: number;
  /** 整个下载最多用多久 */
  totalMs?: number;
}

// #region verify
/** 安装之前再核对一遍：包可能是几天前下载的 */
export async function verifyPackage(path: string, file: ReleaseFile): Promise<void> {
  const hash = createHash('sha256');
  try {
    const { size } = await stat(path);
    if (size !== file.size) throw new UpdateError('corrupt');
    await pipeline(createReadStream(path), hash);
  } catch (cause) {
    // 文件被清理掉了也一样：都要重新下载
    throw new UpdateError('corrupt', { cause });
  }
  if (hash.digest('hex') !== file.sha256) throw new UpdateError('corrupt');
}
// #endregion verify

// #region download
/** 下载一个包，核对过才放到正式的文件名下，返回它的路径 */
export async function downloadPackage(file: ReleaseFile, options: DownloadOptions) {
  const { directory, onProgress, idleMs = 30_000, totalMs = 30 * 60_000 } = options;
  await mkdir(directory, { recursive: true });
  const target = join(directory, `${file.sha256}.zip`);
  if (await isIntact(target, file)) return target;

  const partial = `${target}.${randomUUID()}.partial`;
  const controller = new AbortController();
  const stop = () => controller.abort(new UpdateError('stalled'));
  const idle = setTimeout(stop, idleMs);
  const total = setTimeout(stop, totalMs);
  try {
    const response = await fetch(file.url, { signal: controller.signal });
    if (!response.ok || !response.body) throw new UpdateError('network');
    const written = await writeStream(response.body, partial, file.size, (received) => {
      idle.refresh();
      onProgress?.(received, file.size);
    });
    if (written.received < file.size) throw new UpdateError('network');
    if (written.sha256 !== file.sha256) throw new UpdateError('corrupt');
    await rename(partial, target);
    return target;
  } catch (error) {
    controller.abort();
    throw error instanceof UpdateError ? error : new UpdateError('network', { cause: error });
  } finally {
    clearTimeout(idle);
    clearTimeout(total);
    await rm(partial, { force: true });
  }
}

async function isIntact(path: string, file: ReleaseFile) {
  return verifyPackage(path, file).then(
    () => true,
    () => false,
  );
}
// #endregion download

// #region write
/** 边收边写边算摘要，超过清单写的大小就停 */
async function writeStream(
  body: AsyncIterable<Uint8Array>,
  path: string,
  size: number,
  onReceived: (received: number) => void,
) {
  const hash = createHash('sha256');
  const output = await open(path, 'wx');
  let received = 0;
  try {
    for await (const chunk of body) {
      received += chunk.byteLength;
      if (received > size) throw new UpdateError('too_large');
      hash.update(chunk);
      await output.writeFile(chunk);
      onReceived(received);
    }
    await output.sync();
  } finally {
    await output.close();
  }
  return { received, sha256: hash.digest('hex') };
}
// #endregion write
