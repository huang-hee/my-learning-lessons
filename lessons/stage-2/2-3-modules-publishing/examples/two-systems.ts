// ESM 与 CommonJS 的四个差别：加载时机、顶层 this、导出绑定、__dirname。
// 在课程目录 lessons/stage-2/2-3-modules-publishing 下运行：node examples/two-systems.ts
import { indent, sandbox } from './sandbox.ts';

// region timing
const timing = {
  'dep.cjs': `console.log('  dep 执行');`,
  'main.cjs': `console.log('  main 开始');
require('./dep.cjs');
console.log('  main 结束');`,
  'dep.mjs': `console.log('  dep 执行');`,
  'main.mjs': `console.log('  main 开始');
import './dep.mjs';
console.log('  main 结束');`,
};
// endregion timing

// region binding
const binding = {
  'counter.mjs': `export let count = 0;
export function increment() { count += 1; }`,
  'use-counter.mjs': `import { count, increment } from './counter.mjs';
increment();
console.log('ESM：increment() 之后 count =', count);`,
  'counter.cjs': `let count = 0;
function increment() { count += 1; }
module.exports = { count, increment };`,
  'use-counter.cjs': `const counter = require('./counter.cjs');
counter.increment();
console.log('CommonJS：increment() 之后 count =', counter.count);`,
};
// endregion binding

// region context
const context = {
  'where.cjs': `console.log('CommonJS：this === module.exports', this === module.exports, '；__dirname', typeof __dirname);`,
  'where.mjs': `console.log('ESM：this', this, '；__dirname', typeof __dirname, '；import.meta.dirname', typeof import.meta.dirname);`,
};
// endregion context

const box = sandbox({ ...timing, ...binding, ...context });
try {
  console.log('① 加载时机：CommonJS 的 require 运行到那一行才加载');
  console.log(indent(box.node(['main.cjs']).stdout));
  console.log('   ESM 的 import 写在中间，也在模块代码运行之前就加载、执行完');
  console.log(indent(box.node(['main.mjs']).stdout));

  console.log('② 导出绑定：ESM 导入的是变量本身，CommonJS 拿到的是赋值那一刻的值');
  console.log(indent(box.node(['use-counter.mjs']).stdout));
  console.log(indent(box.node(['use-counter.cjs']).stdout));

  console.log('③ 顶层 this 和 __dirname');
  console.log(indent(box.node(['where.cjs']).stdout));
  console.log(indent(box.node(['where.mjs']).stdout));
} finally {
  box.remove();
}
