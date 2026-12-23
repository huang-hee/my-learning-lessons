/**
 * 把第 5 阶段的工作台构建成桌面页面：node build.mjs <输出目录>
 * 复制 5.18 的参考答案，换掉知识库和「保存报告」两处，其余组件原样使用。
 */
// region prepare
import { access, cp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const outDir = resolve(process.argv[2]);
const here = fileURLToPath(new URL('./', import.meta.url));
const webLesson = fileURLToPath(
  new URL('../../../../stage-5/5-18-workbench-web/', import.meta.url),
);
const fromWeb = createRequire(join(webLesson, 'package.json'));
const { build } = await import(pathToFileURL(fromWeb.resolve('vite')).href);
const generated = `${outDir}-source`;
const src = join(generated, 'src');

await rm(src, { recursive: true, force: true });
await mkdir(src, { recursive: true });
await cp(join(webLesson, 'solution'), generated, { recursive: true });
await cp(join(here, 'src'), src, { recursive: true });
try {
  await access(join(generated, 'node_modules'));
} catch {
  await symlink(join(webLesson, 'node_modules'), join(generated, 'node_modules'), 'junction');
}
// endregion prepare

async function patch(file, substitutions) {
  const path = join(src, file);
  let source = await readFile(path, 'utf8');
  for (const [anchor, replacement] of substitutions) {
    if (source.split(anchor).length !== 2) {
      throw new Error(`5.18 的 ${file} 已变化，找不到唯一接入点：${anchor}`);
    }
    source = source.replace(anchor, replacement);
  }
  await writeFile(path, source);
}

// region connect
await patch('workbench.ts', [
  [
    "import { emptySource, RunEngine } from './run-engine.ts';",
    "import { emptySource } from './run-engine.ts';\n" +
      "import { desktopKnowledge, DesktopRunEngine } from './desktop.ts';",
  ],
  ['import { demoKnowledge, sessions }', 'import { sessions }'],
  ["import { createHttpKnowledge } from './knowledge.ts';\n", ''],
  [
    `  const [engine] = useState(
    () => new RunEngine(gateway === 'http' ? createHttpKnowledge() : demoKnowledge),
  );`,
    `  const [, setSavingRevision] = useState(0);
  const [engine] = useState(
    () => new DesktopRunEngine(desktopKnowledge, () => setSavingRevision((revision) => revision + 1)),
  );`,
  ],
  ['    gateway,', '    gateway,\n    saving: !!run && engine.isSaving(run.id),'],
  ['        engine.decide(', '        return engine.decideDesktop('],
]);
// endregion connect

await patch('run-engine.ts', [
  [
    'note_id: `note_${run.id}`',
    "note_id: 'noteId' in input && typeof input.noteId === 'string' ? input.noteId : `note_${run.id}`",
  ],
]);

await patch('App.tsx', [
  [
    "import { useWorkbench } from './workbench';",
    "import { describe } from './desktop.ts';\nimport { useWorkbench } from './workbench';",
  ],
  ['  decide,\n}: {', '  decide,\n  saving,\n}: {'],
  ["  decide: Workbench['decide'];", "  decide: Workbench['decide'];\n  saving: boolean;"],
  [
    '  function approve(event: FormEvent<HTMLFormElement>) {',
    '  async function approve(event: FormEvent<HTMLFormElement>) {',
  ],
  [
    'Array.from(args.body).length > 2000',
    "Array.from(args.body).length > 500 || args.body.split('\\n').length > 12",
  ],
  ['报告正文需填写 1–2000 字。', '报告正文需填写 1–500 字，最多 12 行。'],
  [
    "    decide('approve', args);",
    `    if (saving) return;
    setError('');
    try {
      await decide('approve', args);
    } catch (error) {
      setError(describe(error));
    }`,
  ],
  [
    '        <button type="submit" className="primary-button">',
    '        <button type="submit" className="primary-button" disabled={saving}>',
  ],
  [
    "          onClick={() => decide('reject', approval.args)}",
    "          disabled={saving}\n          onClick={() => void decide('reject', approval.args)}",
  ],
  ['  decide,\n  question,', '  decide,\n  saving,\n  question,'],
  ['{runLabels[view.status]}', "{saving ? '正在保存…' : runLabels[view.status]}"],
  [
    '                className="secondary-button"\n                onClick={(event) => {',
    '                className="secondary-button"\n                disabled={saving}\n                onClick={(event) => {',
  ],
  ['          decide={decide}', '          decide={decide}\n          saving={saving}'],
  ["{gateway === 'demo' ? '本地演示' : '课内服务 · 4.20 HTTP'}", '桌面端 · 离线核对'],
  [
    'const { sessions, selected, gateway } = workbench;',
    'const { sessions, selected } = workbench;',
  ],
  ['data-mode={gateway}', 'data-mode="demo"'],
]);

await patch('main.tsx', [
  [
    "import { App } from './App.tsx';",
    "import { App } from './App.tsx';\nimport { DesktopPanel } from './desktop-panel.tsx';",
  ],
  ['    <App />', '    <App />\n    <DesktopPanel />'],
]);

await build({
  configFile: false,
  root: generated,
  base: './',
  resolve: { alias: { '@workbench': src } },
  esbuild: { jsx: 'automatic' },
  build: { outDir, emptyOutDir: true },
  logLevel: 'warn',
});
