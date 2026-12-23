/** 每个包实际会加载哪一份 React。版本号一样也可能是两份，要比真实路径 */
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';

const root = import.meta.dirname;
// region find
const copies = new Map();
const workbench = join(root, 'apps/workbench/package.json');
// 从工作台的位置去找组件库，才能跟着 link: 走到它真正的目录
const ui = join(realpathSync(join(root, 'apps/workbench/node_modules/@desk/ui')), 'package.json');
const dom = realpathSync(createRequire(workbench).resolve('react-dom/package.json'));

for (const [name, from] of [
  ['工作台', workbench],
  ['组件库', ui],
  ['react-dom', dom],
]) {
  const path = realpathSync(createRequire(from).resolve('react/package.json'));
  copies.set(path, [...(copies.get(path) ?? []), name]);
}
for (const [path, users] of copies) console.log(`${users.join('、')} → ${relative(root, path)}`);
console.log(copies.size === 1 ? '只有一份 React' : `有 ${copies.size} 份 React`);
// endregion find
