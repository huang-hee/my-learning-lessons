// 自检：没有 Electron 运行时的时候，课程命令立刻退出并说明原因，不会去下载
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withScratch } from '../examples/scratch.mjs';
import { findElectron } from './electron-runtime.mjs';

const lesson = join(import.meta.dirname, '..');

await withScratch(async (directory) => {
  const empty = join(directory, 'empty');
  await mkdir(empty);
  for (const script of ['dev/build-desktop.mjs', 'examples/injected/run.mjs']) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(lesson, script)], {
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_OVERRIDE_DIST_PATH: empty },
    });
    assert.equal(status, 1, `${script} 应以 1 退出`);
    assert.equal(stdout, '', `${script} 退出之前不应做别的事`);
    assert.match(stderr, /还没有 Electron 运行时[\s\S]*不会自动下载/);
    console.log(`${script}：缺运行时，退出码 1，没有下载`);
  }

  // 装了别的版本也按缺失处理，否则课文说的行为对不上
  const manifest = join(directory, 'package.json');
  await writeFile(manifest, JSON.stringify({ version: '2.0.0' }));
  const { missing } = findElectron(manifest, undefined);
  assert.ok(missing);
  await mkdir(dirname(missing), { recursive: true });
  await writeFile(missing, '');
  await chmod(missing, 0o755);
  await writeFile(join(directory, 'dist/version'), '1.0.0');
  assert.equal(findElectron(manifest, undefined).executable, undefined);
  await writeFile(join(directory, 'dist/version'), 'v2.0.0');
  assert.equal(findElectron(manifest, undefined).executable, missing);
  console.log('版本不一致按缺失处理，一致才启动');
});

// electron 包的入口会自动下载，由 Node 直接运行的脚本不能碰它
for (const folder of ['dev', 'examples', 'examples/injected', 'tests']) {
  for (const entry of await readdir(join(lesson, folder), { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith('.cjs')) continue;
    const source = await readFile(join(lesson, folder, entry.name), 'utf8');
    const loads = /^\s*import (?!type)[^;]*from 'electron'|import\('electron'\)[^.]/m.test(source);
    assert.ok(!loads, `${folder}/${entry.name} 不应加载 electron 包的入口`);
  }
}
console.log('示例和判题都不加载 electron 包的入口');
