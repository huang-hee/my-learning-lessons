// 同一个编辑器，三种导入方式，各构建一次，看首屏多大、是谁把它带进来的。
//   node examples/bundles.ts
import { resolve } from 'node:path';
import { bundle } from '../dev/build.ts';

const lesson = resolve(import.meta.dirname, '..');
// 借用 5.12 装好的 Monaco，本课没有把它写进依赖
const monaco = resolve(lesson, '../5-12-monaco-editor/node_modules/monaco-editor');

const cases = {
  static: '直接导入编辑器',
  barrel: '点击时才 import()，但按钮从 ui.js 导入',
  dynamic: '点击时才 import()，按钮从 button.js 导入',
};
for (const [name, title] of Object.entries(cases)) {
  const { chunks, importPath } = await bundle(`${lesson}/examples/bundles/${name}`, {
    alias: { 'monaco-editor': monaco },
  });
  const initial = chunks.filter((chunk) => chunk.initial);
  const gzip = initial.reduce((sum, chunk) => sum + chunk.gzip, 0) / 1024;
  const heavy = initial.flatMap((chunk) => chunk.modules).find(({ id }) => /^monaco/.test(id));
  const path = heavy && importPath(heavy.id)?.filter((id) => id.startsWith('src/'));
  console.log(`${title}\n  首屏 gzip 后 ${gzip.toFixed(1)} KB`);
  if (path) console.log(`  ${[...path, 'monaco-editor'].join(' → ')}`);
}
