// 比较几种 Monaco 入口打包之后的大小。用生产模式构建，产物只留在内存里
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { bundle } from '../dev/serve.ts';

const lesson = join(import.meta.dirname, '..');
const workers = `import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
globalThis.MonacoEnvironment = {
  getWorker: (_, label) => (label === 'json' ? new JsonWorker() : new EditorWorker()),
};`;
const editorWorker = `import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
globalThis.MonacoEnvironment = { getWorker: () => new EditorWorker() };`;

// #region entries
const core = `import * as monaco from 'monaco-editor/editor/editor.api.js';`;
const features = `import 'monaco-editor/features/register.all.js';`;
const json = `import 'monaco-editor/languages/features/json/register.js';`;
const entries = {
  完整入口: [`import * as monaco from 'monaco-editor';`, workers],
  '核心 + 全部功能 + JSON': [core, features, json, workers],
  '核心 + JSON': [core, json, workers],
  '核心 + 全部功能，没有 JSON': [core, features, editorWorker],
  只有核心: [core, editorWorker],
};
// #endregion entries

const kb = (bytes) => Math.round(bytes / 1000);
const text = (value) => Buffer.from(value);

for (const [name, lines] of Object.entries(entries)) {
  // 临时目录放在课程目录里，才找得到课程安装的依赖
  const root = await mkdtemp(join(lesson, '.size-'));
  try {
    await writeFile(join(root, 'index.html'), '<script type="module" src="./main.js"></script>');
    await writeFile(
      join(root, 'main.js'),
      `${lines.join('\n')}\nmonaco.editor.create(document.body, { value: '{}', language: 'json' });`,
    );
    const output = await bundle(root, { minify: true });
    const files = output.map((file) => ({
      name: file.fileName,
      body: text(file.type === 'chunk' ? file.code : file.source),
    }));
    const isWorker = (file) => file.name.includes('.worker');
    // 打开一个 JSON 编辑器时页面要下载的脚本：入口块，加上 JSON 语言特性那一块
    const opened = files.filter((file) =>
      /assets\/(index|jsonMode|workers)-.*\.js$/.test(file.name),
    );
    const sum = (list) => list.reduce((total, { body }) => total + body.length, 0);
    const zipped = opened.reduce((total, { body }) => total + gzipSync(body).length, 0);
    console.log(name);
    console.log(`  打开 JSON 时下载的脚本 ${kb(sum(opened))} KB，gzip 后 ${kb(zipped)} KB`);
    console.log(
      `  worker ${files
        .filter(isWorker)
        .map((file) => `${file.name.replace(/^assets\/|\.worker.*$/g, '')} ${kb(file.body.length)}`)
        .join('、')}`,
    );
    console.log(`  全部产物 ${files.length} 个文件，${kb(sum(files))} KB`);
  } finally {
    await rm(root, { recursive: true });
  }
}
