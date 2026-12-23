import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { MUTATIONS, type Mutation } from './mutations.ts';

/**
 * 契约测试自己的测试：在参考实现的副本里逐个植入错误，确认对应的用例会失败。
 * 用例写了却拦不住错误时，看运行结果是看不出来的，只有这样才能发现。
 */

const USAGE =
  '用法：pnpm --filter @mll/agent-core-contract-tests self-check [--target node|python|rust|java] [--only 文字]';
const packageDir = fileURLToPath(new URL('../..', import.meta.url));
const repoDir = join(packageDir, '../../..');
const readmePath = join(packageDir, 'README.md');
/** 副本里不需要的目录：依赖、编译产物和运行数据。 */
const SKIPPED = new Set(['node_modules', '.venv', 'target', 'data', '__pycache__']);

interface Result {
  /** 只统计名字含指定文字的用例。 */
  passed: number;
  failed: number;
  output: string;
}

const { values } = parseArgs({
  options: {
    target: { type: 'string' },
    only: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
    'write-readme': { type: 'boolean' },
  },
  // pnpm 会把 `--` 原样传进来
  allowPositionals: true,
});

if (values.help === true) {
  console.log(USAGE);
  process.exit(0);
}
if (values['write-readme'] === true) {
  writeFileSync(readmePath, readmeWithTable());
  process.exit(0);
}
if (readFileSync(readmePath, 'utf8') !== readmeWithTable()) {
  console.error('README 里的表格和 mutations.ts 不一致，加 --write-readme 运行一次来更新');
  process.exit(1);
}

const selected = MUTATIONS.filter(
  ({ target, title }) =>
    (values.target === undefined || target === values.target) &&
    (values.only === undefined || title.includes(values.only)),
);
if (selected.length === 0) {
  console.error(`没有符合条件的错误。\n${USAGE}`);
  process.exit(1);
}

// macOS 的临时目录是符号链接，换成真实路径，避免工具把同一个文件当成两个
const workDir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-core-self-check-')));
process.on('exit', () => rmSync(workDir, { recursive: true, force: true }));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(1));

let problems = 0;
for (const target of new Set(selected.map((mutation) => mutation.target))) {
  const mutations = selected.filter((mutation) => mutation.target === target);
  const dir = copyTarget(target);
  // 没有植入错误时必须全部通过，否则下面的失败说明不了什么
  const clean = await runCases(dir, mutations);
  if (clean.failed > 0 || clean.passed === 0) {
    console.error(`${target}：没有植入错误时就有用例失败，或者没有找到用例\n${clean.output}`);
    problems += 1;
    continue;
  }
  for (const mutation of mutations) problems += (await check(dir, mutation)) ? 0 : 1;
}
console.log(
  problems === 0
    ? `植入的 ${selected.length} 处错误全部被拦住`
    : `有 ${problems} 处问题：用例没有拦住错误，或者植入失败`,
);
process.exitCode = problems === 0 ? 0 : 1;

/** 植入一处错误、跑对应的用例、再还原。 */
async function check(dir: string, mutation: Mutation): Promise<boolean> {
  const originals = new Map<string, string>();
  try {
    for (const { file, find, replace } of mutation.edits) {
      const path = join(dir, file);
      const source = readFileSync(path, 'utf8');
      if (source.split(find).length !== 2) {
        console.error(`植入失败 ${mutation.title}：${file} 里没有恰好一处「${find}」`);
        return false;
      }
      if (!originals.has(path)) originals.set(path, source);
      writeFileSync(
        path,
        source.replace(find, () => replace),
      );
    }
    const { passed, failed, output } = await runCases(dir, [mutation]);
    if (failed > 0) {
      console.log(`已拦住 ${mutation.target} ${mutation.title}`);
      return true;
    }
    console.error(
      passed === 0
        ? `没有运行到用例（副本可能启动不了，或者用例改了名字） ${mutation.title}：${mutation.file}「${mutation.test}」\n${output}`
        : `没有拦住 ${mutation.target} ${mutation.title}：${mutation.file}「${mutation.test}」仍然通过`,
    );
    return false;
  } finally {
    for (const [path, source] of originals) writeFileSync(path, source);
  }
}

/** 副本保持原来的目录层级：Node 版会用相对路径引用 packages/contracts。 */
function copyTarget(target: string): string {
  const copy = (path: string) => {
    cpSync(join(repoDir, path), join(workDir, path), {
      recursive: true,
      filter: (source) => !SKIPPED.has(basename(source)),
    });
    return join(workDir, path);
  };
  if (target === 'node') copy('packages/contracts');
  return copy(`projects/agent-core/${target}`);
}

async function runCases(
  dir: string,
  cases: Pick<Mutation, 'file' | 'test' | 'extended'>[],
): Promise<Result> {
  // 其他几份实现的启动命令会自己编译，Java 版启动的是打好的 JAR，改了代码要先重新打包
  if (existsSync(join(dir, 'pom.xml'))) {
    const build = await run('mvn', ['-q', '-B', '-Dmaven.test.skip=true', 'package'], dir);
    if (build !== '') return { passed: 0, failed: 0, output: build };
  }
  // 两个集合是两次运行
  const total: Result = { passed: 0, failed: 0, output: '' };
  for (const extended of [false, true]) {
    const chosen = cases.filter((item) => (item.extended === true) === extended);
    if (chosen.length === 0) continue;
    const { passed, failed, output } = await runSuite(dir, chosen, extended);
    total.passed += passed;
    total.failed += failed;
    total.output += output;
  }
  return total;
}

async function runSuite(
  dir: string,
  cases: Pick<Mutation, 'file' | 'test'>[],
  extended: boolean,
): Promise<Result> {
  const report = join(workDir, 'report.json');
  rmSync(report, { force: true });
  const pattern = cases.map(({ test }) => test.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|');
  const files = [
    ...new Set(cases.map(({ file }) => `${extended ? 'tests-extended' : 'tests'}/${file}.test.ts`)),
  ];
  const output = await run(process.execPath, [
    join(packageDir, 'src/cli.ts'),
    ...['--target', dir, ...(extended ? ['--extended'] : []), '--', ...files, '-t', pattern],
    ...['--reporter=json', `--outputFile=${report}`],
  ]);
  if (!existsSync(report)) return { passed: 0, failed: 0, output };
  const { testResults } = JSON.parse(readFileSync(report, 'utf8')) as {
    testResults: { assertionResults: { title: string; status: string }[] }[];
  };
  const matched = testResults
    .flatMap(({ assertionResults }) => assertionResults)
    .filter(({ title }) => cases.some(({ test }) => title.includes(test)));
  const count = (status: string) => matched.filter((item) => item.status === status).length;
  return { passed: count('passed'), failed: count('failed'), output };
}

function run(command: string, args: string[], cwd = packageDir): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.once('error', reject);
    child.once('close', () => resolve(output));
  });
}

function readmeWithTable(): string {
  const rows = MUTATIONS.map(
    ({ target, title, file, test }) =>
      `| ${title} | ${target} | \`${file}\`「${test.replaceAll('|', '\\|')}」 |`,
  );
  const table = ['| 植入的错误 | 实现 | 拦住它的用例 |', '| --- | --- | --- |', ...rows].join('\n');
  return readFileSync(readmePath, 'utf8').replace(
    /(<!-- self-check:start[^\n]*-->\n)[\s\S]*?(\n<!-- self-check:end -->)/,
    (_, start: string, end: string) => `${start}\n${table}\n${end}`,
  );
}
