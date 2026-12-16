// Node 怎么判断一个文件是 ESM 还是 CommonJS：扩展名、最近的 package.json 的 type、语法探测。
// 在课程目录 lessons/stage-2/2-3-modules-publishing 下运行：node examples/which-format.ts
import { pad, sandbox } from './sandbox.ts';

// region probe
// 每个文件只打印自己被当成了哪种模块：CommonJS 里有 require，ESM 里没有
const report = `console.log(typeof require === 'function' ? 'CommonJS' : 'ESM');`;
const withImport = `import 'node:path';\n${report}`;
// endregion probe

const box = sandbox({
  'no-type/package.json': '{}',
  'no-type/plain.js': report,
  'no-type/has-import.js': withImport,
  'no-type/has-import.ts': `const label: string = 'ts';\n${withImport}`,
  'no-type/explicit.mjs': report,
  'module/package.json': '{ "type": "module" }',
  'module/plain.js': report,
  'module/explicit.cjs': report,
  'commonjs/package.json': '{ "type": "commonjs" }',
  'commonjs/has-import.js': withImport,
});

const cases = [
  ['no-type/plain.js', '没写 type'],
  ['no-type/has-import.js', '没写 type'],
  ['no-type/has-import.ts', '没写 type'],
  ['no-type/explicit.mjs', '没写 type'],
  ['module/plain.js', '"type": "module"'],
  ['module/explicit.cjs', '"type": "module"'],
  ['commonjs/has-import.js', '"type": "commonjs"'],
] as const;

try {
  console.log(`${pad('文件', 24)}${pad('package.json', 20)}结果`);
  for (const [file, type] of cases) {
    const { stdout, stderr } = box.node([file]);
    const warning = /MODULE_TYPELESS_PACKAGE_JSON/.test(stderr) ? '，有警告' : '';
    const result = stdout !== '' ? `${stdout}${warning}` : `报 ${/\w*Error/.exec(stderr)?.[0]}`;
    console.log(`${pad(file, 24)}${pad(type, 20)}${result}`);
  }
} finally {
  box.remove();
}
