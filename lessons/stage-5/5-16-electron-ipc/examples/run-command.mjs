// 路径策略管得住 readText，管不住从这个目录里启动的命令
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createFiles } from '../solution/desktop/files.mjs';
import { createFolderPolicy } from '../solution/desktop/folder-policy.mjs';
import { withScratch } from './scratch.mjs';

await withScratch(async (base) => {
  const root = join(base, '差旅资料');
  await mkdir(root);
  await writeFile(join(base, '工资.md'), '机密');
  const policy = createFolderPolicy();
  const { folderId } = await policy.grant(root);

  // #region compare
  await createFiles(policy, () => Promise.resolve(false))
    .readText(folderId, '../工资.md')
    .catch((error) => console.log('readText：', error.code));

  const script = `console.log(require('fs').readFileSync('../工资.md', 'utf8'))`;
  const output = execFileSync(process.execPath, ['-e', script], { cwd: root, encoding: 'utf8' });
  console.log('在授权目录里启动的命令：读到了', output.trim());
  // #endregion compare
});
