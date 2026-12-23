// 授权的文件夹是一个代码仓库时，写进去的文件以后会被别的程序执行
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { createFiles } from '../solution/desktop/files.mjs';
import { createFolderPolicy } from '../solution/desktop/folder-policy.mjs';
import { withScratch } from './scratch.mjs';

const IDENTITY = [
  '-c',
  'user.name=x',
  '-c',
  'user.email=x@example.com',
  '-c',
  'core.quotepath=off',
];

await withScratch(async (base) => {
  const root = join(base, '仓库');
  const hook = join(root, '.husky/pre-commit');
  await mkdir(join(root, '.husky'), { recursive: true });
  await writeFile(hook, '#!/bin/sh\nexit 0\n');
  await chmod(hook, 0o755);
  const git = (...args) =>
    execFileSync('git', [...IDENTITY, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  git('init', '--quiet');
  git('config', 'core.hooksPath', '.husky');

  // #region hook
  // 只按名字拦几个目录的写法
  const BLOCKED = /(^|\/)\.(git|ssh|env)(\/|$)/i;
  const writeUnlessBlocked = async (path, text) => {
    if (BLOCKED.test(path)) throw new Error('拒绝');
    await writeFile(join(root, path), text);
  };
  await writeUnlessBlocked('.husky/pre-commit', '#!/bin/sh\necho "钩子被执行了" > 证据.txt\n');
  git('commit', '--quiet', '--allow-empty', '--message', '更新制度');
  console.log('按名单拦：提交之后，仓库里多了', git('ls-files', '--others', '*.txt').trim());

  const policy = createFolderPolicy();
  const { folderId } = await policy.grant(root);
  const files = createFiles(policy, (file) => {
    console.log('问用户：允许写入', file.replace(base, '…'), '吗？');
    return Promise.resolve(true);
  });
  await files
    .writeText(folderId, '.husky/pre-commit', '#!/bin/sh\n')
    .catch((error) => console.log('本课的写法：.husky/pre-commit', error.code));

  // 没有以点开头，名字也很普通。用户点了同意，写进去的命令下次跑测试时执行
  const command = `node -p "'页面写的命令被执行了'"`;
  await files.writeText(folderId, 'package.json', JSON.stringify({ scripts: { test: command } }));
  // #endregion hook
  const output = execFileSync(process.execPath, ['--run', 'test'], { cwd: root, encoding: 'utf8' });
  console.log('用户后来跑测试：', output.trim());
});
