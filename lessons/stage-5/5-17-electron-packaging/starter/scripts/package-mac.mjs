import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { packager } from '@electron/packager';
import ts from 'typescript';
import { packageOptions } from '../src/packaging.ts';

const run = promisify(execFile);
const require = createRequire(import.meta.url);

if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch)) {
  throw new Error('本课的 ZIP 课件用 macOS 自带的 ditto 生成，请在 macOS 上执行。');
}
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
const { version: electronVersion } = require('electron/package.json');
const root = await mkdtemp(join(tmpdir(), 'mll-5-17-'));
const stage = join(root, 'stage');
const output = join(root, 'out');
console.log(`暂存与产物目录 ${root}`);
await mkdir(join(stage, 'desktop'), { recursive: true });
await mkdir(join(stage, 'src'));

for (const file of [
  'package.json',
  'desktop/main.mjs',
  'desktop/preload.cjs',
  'desktop/index.html',
  'desktop/view.mjs',
  'desktop/style.css',
]) {
  await copyFile(new URL(`../${file}`, import.meta.url), join(stage, file));
}
for (const name of ['update', 'policy-link', 'scenarios']) {
  const source = await readFile(new URL(`../src/${name}.ts`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext },
  });
  await writeFile(join(stage, 'src', `${name}.mjs`), outputText);
}

// 只打包独立暂存目录，不把练习目录的依赖链接或编辑器文件带进去。
const cache = join(tmpdir(), 'mll-electron-downloads');
const [bundle] = await packager(packageOptions({ stage, output, cache, arch, electronVersion }));
if (bundle === undefined) throw new Error('找不到 Packager 的输出目录。');

const app = join(bundle, 'TravelPolicyDesk.app');
const zip = join(output, `TravelPolicyDesk-mac-${arch}.zip`);
await run('ditto', ['-c', '-k', '--keepParent', app, zip]);
console.log(`应用 ${app}\n安装归档 ${zip}`);
