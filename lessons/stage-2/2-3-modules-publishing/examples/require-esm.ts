// require(esm)：CommonJS 直接 require 一个 ES 模块，拿到什么、什么情况下不行。
// 在课程目录 lessons/stage-2/2-3-modules-publishing 下运行：node examples/require-esm.ts
import { indent, sandbox } from './sandbox.ts';

// region modules
const modules = {
  'point.mjs': `export default class Point {}
export function distance() { return 0; }`,
  'only-point.mjs': `export default class Point {}
export { Point as 'module.exports' };`,
  'config.mjs': `export const config = await Promise.resolve({ retries: 3 });`,
  'main.cjs': `const point = require('./point.mjs');
console.log('require 拿到的：', point);
console.log("导出名叫 'module.exports' 时：", require('./only-point.mjs'));
try {
  require('./config.mjs');
} catch (error) {
  console.log('有顶层 await 的模块：', error.code);
}`,
};
// endregion modules

const box = sandbox(modules);
try {
  console.log(
    `① 这台机器的 Node（process.features.require_module = ${process.features.require_module}）`,
  );
  console.log(indent(box.node(['main.cjs']).stdout));
  console.log('② 加上 --no-require-module 关掉 require(esm)，相当于 Node 22.12、20.19 之前');
  const legacy = box.node(['--no-require-module', 'main.cjs']);
  console.log(indent(`require('./point.mjs') 报 ${/ERR_\w+/.exec(legacy.stderr)?.[0]}`));
} finally {
  box.remove();
}
