import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { artifactPath, readCurrent } from '../../solution/src/storage.ts';

const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--mine' && arg !== '--keep')) {
  throw new Error('可选参数为 --mine（读取 workspace/6.6）和 --keep（保留本次临时目录）');
}
const target = args.includes('--mine')
  ? fileURLToPath(new URL('../../../../../workspace/6.6/', import.meta.url))
  : fileURLToPath(new URL('../../solution/', import.meta.url));
if (!existsSync(join(target, 'src', 'index.ts'))) {
  throw new Error('找不到目标代码，请先从课程仓库根运行 pnpm lesson start 6.6');
}
if (process.platform === 'win32')
  throw new Error('本地 Git 演练使用 POSIX shell，请使用 macOS 或 Linux');

const isolatedEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
);
const env = {
  ...isolatedEnv,
  GIT_ALLOW_PROTOCOL: 'file',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
};

const lab = mkdtempSync(join(tmpdir(), 'mll-ci-6-6-'));
const bare = join(lab, 'receiver.git');
const source = join(lab, 'source');
const root = join(lab, 'published');
const runner = join(lab, 'runner');

function git(directory: string, ...command: string[]): string {
  return execFileSync('git', ['-C', directory, ...command], { env, encoding: 'utf8' }).trim();
}

function submit(version: number, nightlyCap: number, humanReview: boolean): string {
  writeFileSync(
    join(source, 'policy.json'),
    JSON.stringify({ version, nightlyCap, humanReview }) + '\n',
  );
  git(source, 'add', 'policy.json');
  git(
    source,
    '-c',
    'user.name=CI Lesson',
    '-c',
    'user.email=ci-lesson@example.invalid',
    'commit',
    '-m',
    `policy-v${version}`,
  );
  const commit = git(source, 'rev-parse', 'HEAD');
  git(source, 'push', 'origin', 'HEAD:refs/heads/main');
  assert.equal(git(bare, 'rev-parse', 'refs/heads/main'), commit);
  return commit;
}

try {
  git(lab, 'init', '--bare', '--initial-branch=main', '--template=', bare);
  git(lab, 'init', '--initial-branch=main', '--template=', source);
  git(source, 'remote', 'add', 'origin', bare);
  const hook = join(bare, 'hooks', 'post-receive');
  mkdirSync(join(bare, 'hooks'), { recursive: true });
  copyFileSync(new URL('./post-receive', import.meta.url), hook);
  chmodSync(hook, 0o755);

  cpSync(join(target, 'src'), join(runner, 'src'), { recursive: true });
  writeFileSync(join(runner, 'package.json'), '{"type":"module"}\n');

  console.log('① 推送两个可发布提交');
  const first = submit(1, 500, true);
  assert.equal(readCurrent(root).commit, first);
  const firstBytes = readFileSync(artifactPath(root, first));
  const second = submit(2, 650, true);
  assert.equal(readCurrent(root).commit, second);
  assert.equal(readCurrent(root).nightlyCap, 650);

  console.log('② 推送取消人工确认的课堂样本');
  const bad = submit(3, 710, false);
  assert.equal(existsSync(artifactPath(root, bad)), false);
  assert.equal(readCurrent(root).commit, second);
  assert.match(readFileSync(join(root, 'runs.log'), 'utf8'), new RegExp(`发布失败 ${bad}`));
  console.log('Git main 已更新到第 3 版提交，当前产物仍是第 2 版（650 元）');

  console.log('③ 回滚并对比已归档的字节');
  execFileSync(process.execPath, [join(runner, 'src', 'rollback.ts'), root, first], {
    stdio: 'inherit',
  });
  assert.equal(
    readFileSync(join(root, 'current'), 'utf8').trim(),
    first,
    '回滚后 current 应指向第 1 版提交',
  );
  const restored = readCurrent(root);
  assert.equal(restored.commit, first, '回滚后的归档应记录第 1 版提交');
  assert.equal(restored.version, 1, '回滚后应读到第 1 版制度');
  assert.equal(restored.nightlyCap, 500, '回滚后每晚上限应恢复为 500 元');
  assert.deepEqual(readFileSync(artifactPath(root, first)), firstBytes);
  assert.equal(git(bare, 'rev-parse', 'refs/heads/main'), bad);
  console.log('Git main 仍指向第 3 版提交，当前产物已回到第 1 版（500 元）');
} finally {
  if (args.includes('--keep')) {
    console.log(`本次演练目录 ${resolve(lab)}`);
  } else {
    rmSync(lab, { recursive: true, force: true });
  }
}
