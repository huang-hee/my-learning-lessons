/** 审计包用相对路径读政策源码：依赖没有声明，构建缓存就不知道它变了 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWorkspace } from '../solution/src/index.ts';
import { withWorkspace } from './sandbox.ts';

withWorkspace((root) => {
  const edit = (path: string, change: (text: string) => string) => {
    const file = join(root, path);
    writeFileSync(file, change(readFileSync(file, 'utf8')));
  };
  const build = () => {
    const results = buildWorkspace(root);
    console.log(`  ${results.map(({ name, status }) => `${name} ${status}`).join('，')}`);
    for (const name of ['workbench', 'audit']) {
      const output = readFileSync(join(root, `packages/${name}/dist/index.mjs`), 'utf8');
      console.log(`  ${name} 产物里的金额：${/\d+(?= 元)/.exec(output)?.[0]}`);
    }
  };

  // region cross
  const label = `
import { mkdirSync, writeFileSync } from 'node:fs';
import { getPolicy } from '../policy/src/index.mjs';

mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.mjs', \`export const auditLabel = '核对上限 \${getPolicy().nightlyLimit} 元';\n\`);
`;
  writeFileSync(join(root, 'packages/audit/build.mjs'), label);
  edit('packages/audit/package.json', (text) => text.replace('../../copy-entry.mjs', 'build.mjs'));
  // endregion cross

  console.log('第一次构建');
  build();
  console.log('政策从 650 改到 710，再构建');
  edit('packages/policy/src/index.mjs', (text) => text.replace('650', '710'));
  build();
});
