// 同样导出 300 MB 日志：整份读进来再处理（起始代码）和边读边处理（参考答案），各项内存的峰值。
// 在课程目录 lessons/stage-2/2-4-buffer-stream 下运行：node examples/whole-vs-stream.ts
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const lesson = join(import.meta.dirname, '..');
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} MB`.padStart(8);
console.log('                      rss    heapUsed  arrayBuffers');
for (const [label, dir] of [
  ['整份读进来再处理', 'starter'],
  ['边读边处理      ', 'solution'],
] as const) {
  // 和判题一样：子进程只给 64 MB 的堆，数据边生成边读，不落盘
  const child = spawnSync(
    process.execPath,
    [
      '--max-old-space-size=64',
      join(lesson, 'dev', 'big-export.ts'),
      join(lesson, dir, 'src', 'export.ts'),
      '300',
    ],
    { encoding: 'utf8' },
  );
  const { peak } = JSON.parse(child.stdout.trim().split('\n').at(-1)!) as {
    peak: { rss: number; heapUsed: number; arrayBuffers: number };
  };
  console.log(`${label}  ${mb(peak.rss)}  ${mb(peak.heapUsed)}  ${mb(peak.arrayBuffers)}`);
}
