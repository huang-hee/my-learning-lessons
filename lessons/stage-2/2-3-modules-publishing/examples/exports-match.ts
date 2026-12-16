// exports 怎么匹配：条件按书写顺序、目标不存在不会换下一个、没列出的路径导入不了、imports 只给包自己用。
// 在课程目录 lessons/stage-2/2-3-modules-publishing 下运行：node examples/exports-match.ts
import { indent, pad, sandbox, type Sandbox } from './sandbox.ts';

/** 使用方：对每个路径分别用 import 和 require 加载，打印落到包里的哪个文件，或者报错码 */
const consumer = `import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const short = (path) => path.slice(path.lastIndexOf('/pkg/') + 5);
const tryIt = async (load) => { try { return short(await load()); } catch (e) { return e.code; } };
for (const specifier of process.argv.slice(2)) {
  const viaImport = await tryIt(async () => (await import(specifier)).file);
  const viaRequire = await tryIt(() => require(specifier).file);
  console.log(JSON.stringify([specifier, viaImport, viaRequire]));
}`;

/** 包里每个文件只导出自己的路径 */
const file = (format: 'esm' | 'cjs') =>
  format === 'esm' ? 'export const file = import.meta.filename;' : 'exports.file = __filename;';

const box = sandbox({
  'consumer/package.json': '{ "type": "module" }',
  'consumer/resolve.mjs': consumer,
  'consumer/node_modules/pkg/esm.js': file('esm'),
  'consumer/node_modules/pkg/cjs.cjs': file('cjs'),
  'consumer/node_modules/pkg/fallback.js': file('esm'),
  'consumer/node_modules/pkg/backoff.js': file('esm'),
  'consumer/node_modules/pkg/internal/sleep.js': file('esm'),
  'consumer/node_modules/pkg/uses-imports.js':
    "import { file as sleep } from '#sleep';\nexport const file = sleep;",
});

function show(title: string, exports: unknown, specifiers: string[], extra: object = {}): void {
  writePackage(box, exports, extra);
  console.log(title);
  console.log(indent(`exports：${JSON.stringify(exports)}`));
  const lines = box.node(['consumer/resolve.mjs', ...specifiers]).stdout.split('\n');
  for (const line of lines) {
    const [specifier, viaImport, viaRequire] = JSON.parse(line) as string[];
    // 两种方式结果相同时只写一次，不同时分两行写
    if (viaImport === viaRequire) {
      console.log(indent(`${pad(specifier!, 22)}都是 ${viaImport}`));
    } else {
      console.log(indent(`${pad(specifier!, 22)}import  → ${viaImport}`));
      console.log(indent(`${pad('', 22)}require → ${viaRequire}`));
    }
  }
}

function writePackage(box: Sandbox, exports: unknown, extra: object): void {
  box.write({
    'consumer/node_modules/pkg/package.json': JSON.stringify({
      name: 'pkg',
      type: 'module',
      exports,
      ...extra,
    }),
  });
}

try {
  // region order
  show(
    '① 条件按书写顺序匹配：import 和 require 先遇到哪个就用哪个',
    {
      import: './esm.js',
      require: './cjs.cjs',
      default: './fallback.js',
    },
    ['pkg'],
  );
  show(
    '   同样三项，default 写在最前',
    {
      default: './fallback.js',
      import: './esm.js',
      require: './cjs.cjs',
    },
    ['pkg'],
  );
  // endregion order

  show(
    '② 匹配到的文件不存在时，Node 直接报错，不会换下一个条件',
    {
      import: './missing.js',
      default: './esm.js',
    },
    ['pkg'],
  );

  // region encapsulation
  show(
    '③ 只有列出的路径能导入，文件存在也不行',
    {
      '.': './esm.js',
      './backoff': './backoff.js',
    },
    ['pkg/backoff', 'pkg/backoff.js', 'pkg/internal/sleep.js', 'pkg/package.json'],
  );
  show('   通配的子路径会放出整个目录', { '.': './esm.js', './*': './*.js' }, [
    'pkg/backoff',
    'pkg/internal/sleep',
  ]);
  show(
    '   用 null 把内部目录排除',
    {
      '.': './esm.js',
      './*': './*.js',
      './internal/*': null,
    },
    ['pkg/backoff', 'pkg/internal/sleep'],
  );
  // endregion encapsulation

  // region imports
  show(
    '④ imports 字段：# 开头的路径只在包自己的文件里能用',
    { '.': './esm.js', './uses-imports': './uses-imports.js' },
    ['pkg/uses-imports', '#sleep'],
    { imports: { '#sleep': './internal/sleep.js' } },
  );
  // endregion imports
} finally {
  box.remove();
}
