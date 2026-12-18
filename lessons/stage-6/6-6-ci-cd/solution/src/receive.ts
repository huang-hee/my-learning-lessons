import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { release } from './index.ts';

const root = process.argv[2];
if (!root) throw new Error('缺少发布目录');

mkdirSync(root, { recursive: true });
const log = join(root, 'runs.log');
function record(message: string): void {
  console.log(message);
  appendFileSync(log, message + '\n');
}

// #region receive
for (const line of readFileSync(0, 'utf8').trim().split('\n')) {
  const [, commit, ref] = line.split(' ');
  if (ref !== 'refs/heads/main' || !commit || /^0+$/.test(commit)) continue;

  try {
    const source = execFileSync('git', ['show', `${commit}:policy.json`], { encoding: 'utf8' });
    const policy: unknown = JSON.parse(source);
    release(root, commit, policy);
    record(`发布成功 ${commit}`);
  } catch (error) {
    record(`发布失败 ${commit}，${(error as Error).message}`);
    process.exitCode = 1;
  }
}
// #endregion receive
