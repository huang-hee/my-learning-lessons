import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { filterByPaths, listRepoFiles, planBatches, type Batch } from './batches.ts';
import {
  createOverlayTree,
  findOverlays,
  planOverlayBatches,
  type Overlay,
  type OverlayTree,
} from './overlays.ts';
import { checkOverlayTypes, type TypeProblem } from './type-check.ts';

/**
 * pnpm lint [路径…] [--fix] [--jobs <数>]
 * 分批运行 ESLint，每批一个独立进程，跑完就释放内存；同时跑的批数有上限。
 */
const USAGE = `用法：pnpm lint [路径…] [--fix] [--jobs <数>]
  不写路径时检查整个仓库；写了路径只检查这些目录或文件。
  --fix   自动修复能修的问题
  --jobs  同时运行的批数，默认 2（只有 1 个 CPU 时为 1）`;

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(join(repoRoot, 'package.json'));
const ESLINT_BIN = join(dirname(require.resolve('eslint/package.json')), 'bin', 'eslint.js');
const TSC_BIN = join(dirname(require.resolve('typescript/package.json')), 'bin', 'tsc');

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      fix: { type: 'boolean' },
      jobs: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
} catch (error) {
  console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
  process.exit(2);
}
if (parsed.values.help === true) {
  console.log(USAGE);
  process.exit(0);
}
// 默认同时 2 批，CPU 只有 1 个时就 1 批；只校验显式传入的值
const jobs =
  parsed.values.jobs === undefined
    ? Math.min(2, availableParallelism())
    : Number(parsed.values.jobs);
if (
  parsed.values.jobs !== undefined &&
  (!Number.isInteger(jobs) || jobs < 1 || jobs > availableParallelism())
) {
  console.error(`--jobs 应为 1～${availableParallelism()} 之间的整数\n\n${USAGE}`);
  process.exit(2);
}
const fix = parsed.values.fix === true;

interface LintMessage {
  line?: number;
  column?: number;
  severity: number;
  message: string;
  ruleId: string | null;
}
interface LintResult {
  /** ESLint 给的是绝对路径，runBatch 换成相对仓库根的 */
  filePath: string;
  messages: LintMessage[];
  errorCount: number;
  fatalErrorCount?: number;
  warningCount: number;
}
interface BatchOutcome {
  batch: Batch;
  results: LintResult[];
  /** 进程没正常跑完（崩溃、内存不够、配置出错）时的说明 */
  crash?: string;
  /** 应当检查、却没出现在 ESLint 结果里的文件 */
  missed: string[];
  seconds: number;
}

interface ProcessResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

function runNode(args: string[], cwd: string): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
}

async function runBatch(batch: Batch): Promise<BatchOutcome> {
  const started = Date.now();
  let results: LintResult[] = [];
  let crash: string | undefined;
  let tree: OverlayTree | undefined;
  try {
    if (batch.overlays !== undefined) tree = createOverlayTree(repoRoot, batch.overlays);
    results = await runEslint(batch, tree);
    if (fix) tree?.writeBack();
    if (tree !== undefined) {
      for (const overlay of batch.overlays ?? []) {
        addTypeProblems(results, await typeCheck(tree, overlay));
      }
    }
  } catch (error) {
    crash = error instanceof Error ? error.message : String(error);
  } finally {
    tree?.dispose();
  }
  const linted = new Set(results.map((result) => result.filePath));
  const missed = crash === undefined ? batch.files.filter((file) => !linted.has(file)) : [];
  const seconds = (Date.now() - started) / 1000;
  return { batch, results, ...(crash === undefined ? {} : { crash }), missed, seconds };
}

/** 跑一批 ESLint，结果里的路径换成相对仓库根的；ESLint 没正常跑完时抛错 */
async function runEslint(batch: Batch, tree: OverlayTree | undefined): Promise<LintResult[]> {
  const cwd = tree?.root ?? repoRoot;
  const { code, signal, stdout, stderr } = await runNode(
    [
      ESLINT_BIN,
      '--format',
      'json',
      // 一批里的文件全被 ESLint 的配置忽略时不报错退出，交给下面的漏检核对报出来
      '--no-error-on-unmatched-pattern',
      ...(fix ? ['--fix'] : []),
      '--',
      ...batch.targets,
    ],
    cwd,
  );
  // ESLint 的退出码：0 没有错误，1 有错误，2 及以上是它自己出了问题（配置错误、崩溃）
  if (signal !== null || (code !== 0 && code !== 1)) {
    throw new Error(
      `ESLint 没有正常结束（${signal === null ? `退出码 ${code}` : `信号 ${signal}`}）：\n${tail(stderr || stdout)}`,
    );
  }
  let results: LintResult[];
  try {
    results = JSON.parse(stdout) as LintResult[];
  } catch {
    throw new Error(`ESLint 的输出无法解析：\n${tail(stderr || stdout)}`);
  }
  // 直接点名的文件被配置忽略时，ESLint 只给一条「File ignored」的警告、并没有检查它：算漏检
  return results
    .filter((result) => !ignoredNotice(result))
    .map((result) => {
      const path = toRelative(cwd, result.filePath);
      const filePath = tree?.toSource(path) ?? path;
      // 有的规则把文件的绝对路径写进说明，叠加检查时那是临时目录
      const messages = result.messages.map((item) => ({
        ...item,
        message: item.message.replaceAll(result.filePath, join(repoRoot, filePath)),
      }));
      return { ...result, filePath, messages };
    });
}

function typeCheck(tree: OverlayTree, overlay: Overlay): Promise<TypeProblem[]> {
  return checkOverlayTypes(tree, overlay, async (args) => {
    const { code, stdout, stderr } = await runNode([TSC_BIN, ...args], tree.root);
    return { code, output: stdout + stderr };
  });
}

/** 类型错误和 ESLint 的错误一起按文件列出 */
function addTypeProblems(results: LintResult[], problems: TypeProblem[]): void {
  for (const { file, line, column, code, message } of problems) {
    let result = results.find((item) => item.filePath === file);
    if (result === undefined) {
      result = { filePath: file, messages: [], errorCount: 0, warningCount: 0 };
      results.push(result);
    }
    result.messages.push({ line, column, severity: 2, message, ruleId: code });
    result.errorCount += 1;
  }
}

function ignoredNotice(result: LintResult): boolean {
  return (
    result.messages.length === 1 &&
    result.messages[0]!.ruleId === null &&
    /^File ignored\b/.test(result.messages[0]!.message)
  );
}

function toRelative(root: string, path: string): string {
  return relative(root, path).split('\\').join('/');
}

function tail(text: string, lines = 30): string {
  return text.trim().split('\n').slice(-lines).join('\n');
}

async function runAll(batches: Batch[]): Promise<BatchOutcome[]> {
  const outcomes: BatchOutcome[] = new Array<BatchOutcome>(batches.length);
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const index = next;
      next += 1;
      const outcome = await runBatch(batches[index]!);
      outcomes[index] = outcome;
      const problems = outcome.results.reduce((sum, r) => sum + r.errorCount + r.warningCount, 0);
      const mark =
        outcome.crash !== undefined || outcome.missed.length > 0 || problems > 0 ? '✗' : '✓';
      console.error(
        `${mark} ${outcome.batch.name}（${outcome.batch.files.length} 个文件，${outcome.seconds.toFixed(1)} 秒）`,
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, batches.length) }, worker));
  return outcomes;
}

const repoFiles = listRepoFiles(repoRoot);
const files = filterByPaths(repoFiles.lint, parsed.positionals);
if (files.length === 0) {
  console.error(
    parsed.positionals.length > 0
      ? `指定的路径下没有要检查的文件：${parsed.positionals.join('、')}`
      : '没有要检查的文件',
  );
  process.exit(parsed.positionals.length > 0 ? 2 : 0);
}
// 指定了路径时只把这些文件交给 ESLint，不把它们所在的整个目录拉进来
const { overlays, rest } = findOverlays(repoRoot, files);
const batches = [
  ...planBatches(rest, repoFiles.tsconfigs).map((batch) =>
    parsed.positionals.length > 0 ? { ...batch, targets: batch.files } : batch,
  ),
  ...planOverlayBatches(overlays),
];
console.error(
  `分 ${batches.length} 批检查 ${files.length} 个文件，同时运行 ${Math.min(jobs, batches.length)} 批${fix ? '，自动修复' : ''}`,
);
const outcomes = await runAll(batches);

// 按批的顺序输出问题，同一个文件的问题放在一起，格式与 ESLint 默认的一致
let errors = 0;
let warnings = 0;
for (const outcome of outcomes) {
  for (const result of outcome.results) {
    errors += result.errorCount;
    warnings += result.warningCount;
    if (result.messages.length === 0) continue;
    console.log(`\n${result.filePath}`);
    for (const message of result.messages) {
      const where = `${message.line ?? 0}:${message.column ?? 0}`;
      const level = message.severity === 2 ? 'error' : 'warning';
      console.log(`  ${where}  ${level}  ${message.message}  ${message.ruleId ?? ''}`.trimEnd());
    }
  }
}
const crashed = outcomes.filter((outcome) => outcome.crash !== undefined);
for (const outcome of crashed)
  console.log(`\n${outcome.batch.name} 这一批没能完成检查：\n${outcome.crash!}`);
const missed = outcomes.flatMap((outcome) => outcome.missed);
if (missed.length > 0) {
  console.log(`\n有 ${missed.length} 个文件应当检查、却没有被任何一批检查到：`);
  for (const file of missed) console.log(`  ${file}`);
}

const summary = [
  `\n检查了 ${batches.length} 批、${files.length} 个文件：${errors} 个错误，${warnings} 个警告`,
  crashed.length > 0 ? `，${crashed.length} 批没能完成` : '',
  missed.length > 0 ? `，${missed.length} 个文件漏检` : '',
].join('');
console.log(summary);
process.exitCode = errors > 0 || crashed.length > 0 || missed.length > 0 ? 1 : 0;
