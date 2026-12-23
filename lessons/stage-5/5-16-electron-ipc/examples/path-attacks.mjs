// 同一组攻击路径，三种检查办法各放过了哪些
import { link, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createFiles } from '../solution/desktop/files.mjs';
import { createFolderPolicy } from '../solution/desktop/folder-policy.mjs';
import { withScratch } from './scratch.mjs';

// #region naive
/** 只比字符串开头 */
async function byPrefix(root, path) {
  const target = resolve(root, path);
  if (!target.startsWith(root)) throw new Error('拒绝');
  return target;
}

/** 按路径规则算相对位置，但没有去看磁盘上到底是什么 */
async function byRelative(root, path) {
  const target = resolve(root, path);
  const inside = relative(root, target);
  if (inside.startsWith('..') || isAbsolute(inside)) throw new Error('拒绝');
  return target;
}
// #endregion naive

await withScratch(async (base) => {
  const root = join(base, '差旅资料');
  const outside = join(base, '差旅资料-旧');
  await mkdir(join(root, '.git/hooks'), { recursive: true });
  await mkdir(join(root, '.husky'));
  await mkdir(outside);
  await writeFile(join(outside, '工资.md'), '机密');
  await writeFile(join(root, '.git/hooks/pre-commit'), '机密');
  await writeFile(join(root, '.husky/pre-commit'), '机密');
  await symlink(outside, join(root, '归档'), 'junction');
  await link(join(outside, '工资.md'), join(root, '硬链接.md'));

  const policy = createFolderPolicy();
  const files = createFiles(policy, () => Promise.resolve(false));
  const { folderId } = await policy.grant(root);
  const checks = {
    字符串前缀: async (path) => readFile(await byPrefix(root, path)),
    相对位置: async (path) => readFile(await byRelative(root, path)),
    本课的写法: (path) => files.readText(folderId, path),
  };

  // #region attacks
  const attacks = {
    '上级目录 ../../': '../../../package.json',
    绝对路径: join(import.meta.dirname, 'scratch.mjs'),
    '名字相近的旁边目录 ../差旅资料-旧': '../差旅资料-旧/工资.md',
    指向外面的符号链接: '归档/工资.md',
    '换了大小写的 .GIT': '.GIT/hooks/pre-commit',
    别处的钩子目录: '.husky/pre-commit',
    指向外面的硬链接: '硬链接.md',
  };
  // #endregion attacks

  for (const [title, path] of Object.entries(attacks)) {
    const results = [];
    for (const [name, check] of Object.entries(checks)) {
      const got = await check(path).then(
        () => '读到了',
        () => '挡住',
      );
      results.push(`${name} ${got}`);
    }
    console.log(`${title}\n  ${results.join('，')}`);
  }
});
