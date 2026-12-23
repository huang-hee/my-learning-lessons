/** 建一个独立的实验工作区：node examples/new-lab.ts [目录] */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createLab } from './lab-files.ts';

const root = resolve(process.argv[2] ?? join(tmpdir(), 'mll-5-2-lab'));
if (existsSync(root)) {
  console.error(`${root} 已经存在。接着用它就行；想重来，先删掉它，或在命令后面写另一个目录。`);
  process.exit(1);
}
createLab(root);
// 要联网：按锁文件下载，并核对里面的版本符不符合供应链规则
execFileSync('pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
console.log(`\n实验工作区建好了，先进入它：\n  cd ${JSON.stringify(root)}`);
