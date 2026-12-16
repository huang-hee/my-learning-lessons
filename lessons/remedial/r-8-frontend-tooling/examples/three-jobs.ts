import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { build, transformWithOxc, type Rolldown } from 'vite';

/**
 * 转译、类型检查、打包是三件事。同一段有类型错误的代码分别交给三种工具，看各自做了什么。
 * 运行：node examples/three-jobs.ts
 */
const dir = mkdtempSync(join(tmpdir(), 'r8-three-jobs-'));

// region source
const files = {
  'label.ts': `export function label(role: 'user' | 'assistant'): string {
  return role === 'user' ? '你' : '助手';
}
`,
  // 故意写错：label 只接受 'user' | 'assistant'
  'main.ts': `import { label } from './label.ts';
export const title: string = label('robot');
`,
};
// endregion source

try {
  for (const [name, code] of Object.entries(files)) writeFileSync(join(dir, name), code);

  // region transpile
  console.log('① 转译：Vite 用 Oxc 把 main.ts 变成 JS，一次只看一个文件');
  const transpiled = await transformWithOxc(files['main.ts'], 'main.ts');
  console.log(indent(transpiled.code));
  // endregion transpile

  // region typecheck
  console.log('② 类型检查：TypeScript 读进全部文件，才知道 label 接受什么');
  const program = ts.createProgram([join(dir, 'main.ts')], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  });
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    console.log(indent(`TS${diagnostic.code} ${text}`));
  }
  // endregion typecheck

  // region bundle
  console.log('③ 打包：Vite 从入口出发，把用到的模块合成一个文件');
  const result = (await build({
    root: dir,
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry: 'main.ts', formats: ['es'], fileName: 'main' },
    },
  })) as Rolldown.RolldownOutput[];
  for (const file of result.flatMap((output) => output.output)) {
    // 打包工具在每段代码前注明来自哪个文件，路径是临时目录，只留文件名
    const code = file.type === 'chunk' ? file.code.replace(/^\/\/ .*\//gm, '// ') : '';
    if (code !== '') console.log(indent(`${file.fileName}：\n${code}`));
  }
  // endregion bundle
} finally {
  rmSync(dir, { recursive: true, force: true });
}

function indent(text: string): string {
  return text
    .trimEnd()
    .split('\n')
    .map((line) => `   ${line}`)
    .join('\n');
}
