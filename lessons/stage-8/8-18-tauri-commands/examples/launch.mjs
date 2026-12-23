// 打开真窗口：node launch.mjs <练习或参考答案目录>。关掉两个窗口后结束。
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const project = resolve(process.argv[2] ?? '.');
console.log('第一次要编译系统 WebView 的绑定，约需 1～3 分钟，之后几秒就能打开。');
const { status } = spawnSync(
  'cargo',
  ['run', '--locked', '--quiet', '--features', 'desktop', '--', join(project, 'samples')],
  { cwd: project, stdio: 'inherit' },
);
process.exitCode = status ?? 1;
