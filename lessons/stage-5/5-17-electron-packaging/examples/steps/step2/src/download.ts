import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReleaseFile } from './manifest.ts';

export interface DownloadOptions {
  /** 包存到哪个目录 */
  directory: string;
  onProgress?: (received: number, total: number) => void;
  /** 多久没有新数据就放弃 */
  idleMs?: number;
  /** 整个下载最多用多久 */
  totalMs?: number;
}

/** 安装之前再核对一遍：包可能是几天前下载的 */
// TODO 第三步：核对大小和摘要，不对就抛 UpdateError('corrupt')
export function verifyPackage(path: string, file: ReleaseFile): Promise<void> {
  void [path, file];
  return Promise.resolve();
}

/** 下载一个包，返回它的路径 */
// TODO 第三步：边收边核对，设好上限，核对过才放到正式的文件名下
export async function downloadPackage(file: ReleaseFile, options: DownloadOptions) {
  const response = await fetch(file.url);
  const content = new Uint8Array(await response.arrayBuffer());
  await mkdir(options.directory, { recursive: true });
  const path = join(options.directory, 'update.zip');
  await writeFile(path, content);
  options.onProgress?.(content.byteLength, file.size);
  return path;
}
