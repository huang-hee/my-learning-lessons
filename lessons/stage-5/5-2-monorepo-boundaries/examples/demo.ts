import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type * as Module from '../solution/src/index.ts';
import { withWorkspace } from './sandbox.ts';

const target = resolve(process.argv[2] ?? join(import.meta.dirname, '..', 'solution'));
const { buildWorkspace } = (await import(
  pathToFileURL(join(target, 'src/index.ts')).href
)) as typeof Module;

function replace(file: string, before: string, after: string): void {
  writeFileSync(file, readFileSync(file, 'utf8').replace(before, after));
}

withWorkspace((root) => {
  const workbench = join(root, 'packages/workbench');
  const show = () => {
    const results = buildWorkspace(root);
    for (const { name, status } of results) {
      console.log(`  ${name}  ${status === 'built' ? '执行' : '命中'}`);
    }
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import { notice } from '@desk/workbench'; console.log(notice);",
      ],
      {
        cwd: workbench,
        encoding: 'utf8',
        timeout: 5000,
      },
    );
    console.log(`  ${output.trim()}`);
  };

  console.log('第 1 幕：从空产物开始，构建后读取公开入口');
  show();
  const denied = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', "import '@desk/policy/src/index.mjs';"],
    { cwd: workbench, encoding: 'utf8', timeout: 5000 },
  );
  console.log(
    `  直读政策源文件：${denied.stderr?.includes('ERR_PACKAGE_PATH_NOT_EXPORTED') ? 'ERR_PACKAGE_PATH_NOT_EXPORTED' : '未观察到预期拒绝'}`,
  );

  console.log('\n第 2 幕：原样重跑');
  show();

  console.log('\n第 3 幕：换用教学样本第 3 版政策');
  const policy = join(root, 'packages/policy/src/index.mjs');
  replace(policy, 'version: 2, nightlyLimit: 650', 'version: 3, nightlyLimit: 710');
  show();

  console.log('\n第 4 幕：只改审计标签');
  replace(join(root, 'packages/audit/src/index.mjs'), '差旅核对', '住宿核对');
  show();
});
