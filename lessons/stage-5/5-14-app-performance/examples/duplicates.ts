// 页面和图表库要的 tiny-date 版本不同，打包以后首屏里有两份。对齐版本以后再打一次。
//   node examples/duplicates.ts
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { bundle, duplicates } from '../dev/build.ts';

// region install
const months = Array.from({ length: 12 }, (_, index) => `${index + 1} 月`);
/** 现造一个包，不联网 */
const pack = (name: string, version: string, code: string) => ({
  [`${name}/package.json`]: JSON.stringify({ name, version, type: 'module', main: 'index.js' }),
  [`${name}/index.js`]: code,
});
const date = (version: string) =>
  pack(
    'tiny-date',
    version,
    `const months = ${JSON.stringify(months)};
export const month = (time) => months[new Date(time).getMonth()] + ' v${version}';`,
  );
const chart = (version: string) =>
  pack(
    'chart-lib',
    version,
    `import { month } from 'tiny-date';
export const axis = (times) => times.map(month).join(' ');`,
  );

/** 包管理器装完的样子：版本对不上时，图表库自己带一份 */
const before = {
  ...date('2.1.0'),
  ...chart('3.0.0'),
  ...Object.fromEntries(
    Object.entries(date('1.4.0')).map(([file, code]) => [`chart-lib/node_modules/${file}`, code]),
  ),
};
/** 图表库升级到 4.0.0，它要的也是 tiny-date 2 */
const after = { ...date('2.1.0'), ...chart('4.0.0') };
// endregion install

const page = `import { axis } from 'chart-lib';
import { month } from 'tiny-date';
document.title = month(Date.now()) + axis([0, Date.now()]);`;

for (const [title, packages] of Object.entries({ 对齐之前: before, 对齐之后: after })) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mll-5-14-duplicates-')));
  try {
    const files = {
      'index.html': '<!doctype html><script type="module" src="/src/main.js"></script>',
      'src/main.js': page,
      ...Object.fromEntries(
        Object.entries(packages).map(([file, code]) => [`node_modules/${file}`, code]),
      ),
    };
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), content);
    }
    // region find
    const { chunks } = await bundle(root);
    const found = duplicates(chunks);
    console.log(`${title}：${found.length === 0 ? '每个包只有一份' : ''}`);
    for (const { name, copies } of found) {
      for (const { version, dir } of copies) {
        console.log(`  ${name} ${version}  ${dir.slice(root.length + 1)}`);
      }
    }
    // endregion find
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
