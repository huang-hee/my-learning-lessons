// #region prepare-web
import { access, cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const desktop = fileURLToPath(new URL('./', import.meta.url));
const webLesson = fileURLToPath(new URL('../../../stage-5/5-18-workbench-web/', import.meta.url));
const fromWeb = createRequire(join(webLesson, 'package.json'));
const { build } = await import(pathToFileURL(fromWeb.resolve('vite')).href);
const generated = join(desktop, 'target', 'web');
const src = join(generated, 'src');
const webModules = join(webLesson, 'node_modules');

await mkdir(src, { recursive: true });
await cp(join(webLesson, 'solution'), generated, { recursive: true });
await cp(join(desktop, 'web'), src, { recursive: true });
try {
  await access(join(generated, 'node_modules'));
} catch {
  await symlink(webModules, join(generated, 'node_modules'), 'junction');
}
// #endregion prepare-web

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

// #region connect-engine
await patch('workbench.ts', [
  [
    "import { emptySource, RunEngine } from './run-engine.ts';",
    "import { emptySource } from './run-engine.ts';\n" +
      "import { desktopKnowledge, DesktopRunEngine } from './desktop-engine.ts';",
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
// #endregion connect-engine

await patch('run-engine.ts', [
  [
    'note_id: `note_${run.id}`',
    "note_id: 'noteId' in input && typeof input.noteId === 'string' ? input.noteId : `note_${run.id}`",
  ],
]);

await patch('App.tsx', [
  ['  decide,\n}: {', '  decide,\n  saving,\n}: {'],
  ["  decide: Workbench['decide'];", "  decide: Workbench['decide'];\n  saving: boolean;"],
  [
    '  function approve(event: FormEvent<HTMLFormElement>) {',
    '  async function approve(event: FormEvent<HTMLFormElement>) {',
  ],
  [
    "    decide('approve', args);",
    `    if (saving) return;
    setError('');
    try {
      await decide('approve', args);
    } catch (error) {
      setError(typeof error === 'string' ? error : '无法保存本地报告，请重试。');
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
    "import { App } from './App.tsx';\nimport { SavedReports } from './saved-reports.tsx';",
  ],
  ['    <App />', '    <App />\n    <SavedReports />'],
]);

await build({
  configFile: false,
  root: generated,
  base: './',
  resolve: { alias: { '@workbench': src } },
  esbuild: { jsx: 'automatic' },
  build: { outDir: join(desktop, 'dist'), emptyOutDir: true },
});
