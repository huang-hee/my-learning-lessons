import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import type * as ExportModule from '../solution/src/export.ts';

/** 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案 */
export const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
export const exportFile = join(target, 'src', 'export.ts');

/** 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致 */
export async function loadExport(): Promise<typeof ExportModule> {
  return (await import(exportFile)) as typeof ExportModule;
}

/** 没满足时抛出「说明 / 期望 / 实际」三段，判题输出按这个格式拆开显示 */
export function fail(message: string, expected: string, actual: string): never {
  throw new Error([message, `期望：${expected}`, `实际：${actual}`].join('\n'));
}

export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}：${error.message}` : String(error);
}

/** 收集写进来的字节；可以设成卡住（不回调）或者在第几次写入时出错 */
export function collectingSink(
  options: { stuck?: boolean; failOnWrite?: number; error?: Error } = {},
): Writable & { chunks: Buffer[]; writes: number; upstream?: Readable } {
  let writes = 0;
  const chunks: Buffer[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      writes += 1;
      sink.writes = writes;
      if (options.failOnWrite === writes) {
        callback(options.error ?? new Error('目标写入失败'));
        return;
      }
      chunks.push(chunk);
      // 卡住：永远不回调，模拟一个写不动的目标
      if (!options.stuck) callback();
    },
  }) as Writable & { chunks: Buffer[]; writes: number; upstream?: Readable };
  sink.chunks = chunks;
  sink.writes = 0;
  // pipeline 和 pipe 接到目标时会触发 pipe 事件，记下接在目标前面的那一段
  sink.on('pipe', (source: Readable) => {
    sink.upstream = source;
  });
  return sink;
}

/** 把写进目标的 gzip 数据解压、按行切开 */
export function outputLines(sink: { chunks: Buffer[] }): string[] {
  const text = gunzipSync(Buffer.concat(sink.chunks)).toString('utf8');
  return text === '' ? [] : text.replace(/\n$/, '').split('\n');
}

/** 一段文字按给定的片依次送出 */
export function sourceOf(pieces: readonly Buffer[]): Readable {
  return Readable.from(pieces, { objectMode: false });
}

/** 等一个 Promise，最多 ms 毫秒；超时返回 'timeout' */
export async function within<T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
