// 双包隐患：一个包同时带 ESM 和 CommonJS 两份构建，import 和 require 各加载一份时会怎样，怎么修。
// 在课程目录 lessons/stage-2/2-3-modules-publishing 下运行：node examples/dual-hazard.ts
import { indent, sandbox } from './sandbox.ts';

// region builds
// 同一份源码构建出的两份产物：一个类、一个计数器
const esmBuild = `export class RetryError extends Error {}
let calls = 0;
export function retry() { calls += 1; throw new RetryError('失败'); }
export function getCalls() { return calls; }`;
const cjsBuild = `class RetryError extends Error {}
let calls = 0;
exports.RetryError = RetryError;
exports.retry = function retry() { calls += 1; throw new RetryError('失败'); };
exports.getCalls = function getCalls() { return calls; };`;
// endregion builds

// region consumer
// 应用里一部分代码用 import，另一部分（或者某个依赖）用 require
const consumer = `import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const imported = await import('pkg');
const required = require('pkg');
try {
  required.retry();
} catch (error) {
  console.log('require 那份抛出的错误 instanceof import 拿到的 RetryError：', error instanceof imported.RetryError);
}
console.log('计数：import 那份', imported.getCalls(), '，require 那份', required.getCalls());`;
// endregion consumer

const box = sandbox({
  'consumer/package.json': '{ "type": "module" }',
  'consumer/main.mjs': consumer,
  'consumer/node_modules/pkg/index.js': esmBuild,
  'consumer/node_modules/pkg/index.cjs': cjsBuild,
});

function writeExports(exports: object): void {
  box.write({
    'consumer/node_modules/pkg/package.json': JSON.stringify({
      name: 'pkg',
      type: 'module',
      exports,
    }),
  });
}

try {
  // region naive
  writeExports({ import: './index.js', require: './index.cjs' });
  // endregion naive
  console.log('① import 指向 ESM，require 指向 CommonJS');
  console.log(indent(box.node(['consumer/main.mjs']).stdout));

  // region module-sync
  writeExports({ 'module-sync': './index.js', default: './index.cjs' });
  // endregion module-sync
  console.log('② module-sync 指向 ESM，default 指向 CommonJS');
  console.log(indent(box.node(['consumer/main.mjs']).stdout));
  console.log('③ 同样的写法，关掉 require(esm)：module-sync 不生效，两边都退到 CommonJS');
  console.log(indent(box.node(['--no-require-module', 'consumer/main.mjs']).stdout));
} finally {
  box.remove();
}
