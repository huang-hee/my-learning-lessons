// TypeScript 怎么按 exports 找类型：不同的模块解析用哪些条件，条件的先后有什么影响。
// 在课程目录 lessons/stage-2/2-3-modules-publishing 下运行：node examples/ts-conditions.ts
import { join } from 'node:path';
import ts from 'typescript';
import { indent, sandbox } from './sandbox.ts';

const box = sandbox({
  'app/package.json': '{ "type": "module" }',
  'app/use.mts': "import { retry } from 'pkg';\nexport const run = retry;",
  'app/use.cts': "import { retry } from 'pkg';\nexport const run = retry;",
  'app/use.ts': "import { retry } from 'pkg';\nexport const run = retry;",
  'app/node_modules/pkg/dist/index.js': 'export function retry() {}',
  'app/node_modules/pkg/dist/index.cjs': 'exports.retry = function retry() {};',
  'app/node_modules/pkg/dist/index.d.ts': 'export declare function retry(): void;',
});

function writeExports(exports: object): void {
  box.write({
    'app/node_modules/pkg/package.json': JSON.stringify({ name: 'pkg', type: 'module', exports }),
  });
}

/** 让 TypeScript 解析一个文件里的导入，返回它打印的解析过程中和条件有关的几行 */
function trace(file: string, resolution: 'nodenext' | 'bundler'): string {
  const options: ts.CompilerOptions =
    resolution === 'nodenext'
      ? { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext }
      : { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const lines: string[] = [];
  const host = ts.createCompilerHost({
    ...options,
    traceResolution: true,
    noEmit: true,
    types: [],
  });
  host.trace = (line) => lines.push(line);
  ts.createProgram(
    [join(box.dir, 'app', file)],
    { ...options, traceResolution: true, noEmit: true, types: [] },
    host,
  );
  return lines
    .filter((line) =>
      /conditions|Matched 'exports'|Failed to resolve|was successfully resolved|was not resolved/.test(
        line,
      ),
    )
    .map((line) =>
      line
        .replaceAll(`${join(box.dir, 'app')}/`, '')
        .replace(/ with Package ID .*?(?= =|$)/, '')
        .replace(/^=+ | =+$/g, '')
        .replace(/^Module name .* was successfully resolved to '(.*)'\.$/, '→ 解析到 $1')
        // bundler 不区分 ESM、CommonJS 文件，只按导入语法选 import 或 require，这里不显示它内部记的模式
        .replace(resolution === 'bundler' ? /^Resolving in \w+ mode with/ : /^$/, 'Resolving with'),
    )
    .join('\n');
}

try {
  // region conditions
  writeExports({
    '.': {
      types: './dist/index.d.ts',
      'module-sync': './dist/index.js',
      default: './dist/index.cjs',
    },
  });
  // endregion conditions
  console.log('① 三种文件各用哪些条件（types 写在最前）');
  for (const [file, resolution] of [
    ['use.mts', 'nodenext'],
    ['use.cts', 'nodenext'],
    ['use.ts', 'bundler'],
  ] as const) {
    console.log(`   ${file}，${resolution}：`);
    console.log(indent(indent(trace(file, resolution))));
  }

  // region default-first
  writeExports({
    '.': {
      default: './dist/index.cjs',
      types: './dist/index.d.ts',
      'module-sync': './dist/index.js',
    },
  });
  // endregion default-first
  console.log('② default 写在最前：先按 .cjs 找旁边的 .d.cts，找不到才看后面的 types');
  console.log(indent(trace('use.mts', 'nodenext')));
} finally {
  box.remove();
}
