// 启动 main.mjs。窗口都不显示，跑完自己退出
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { requireElectron } from '../../dev/electron-runtime.mjs';
import { withScratch } from '../scratch.mjs';

const program = requireElectron();
const entry = join(import.meta.dirname, 'main.mjs');

await withScratch(async (directory) => {
  const child = spawn(program, [...process.argv.slice(2), entry], {
    stdio: 'inherit',
    env: { ...process.env, MLL_SCRATCH: directory },
  });
  process.exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code ?? 1));
  });
});
