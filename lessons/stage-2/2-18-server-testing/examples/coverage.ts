// 覆盖率说明什么、不说明什么：一套只核对状态码的测试，被改错的那几行都执行到了，换上 8 个错误的实现各跑一遍。
// 在课程目录 lessons/stage-2/2-18-server-testing 下运行：node examples/coverage.ts
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { startPostgres } from '@mll/lesson-kit/services';
import { applyPatches, MUTANTS, type Mutant } from '../dev/mutants.ts';

const run = promisify(execFile);
const lessonDir = join(import.meta.dirname, '..');
const testFile = join(lessonDir, 'examples', 'coverage', 'status-codes.test.ts');
// 起一个 PostgreSQL 给下面每次运行共用：测试里的 startPostgres() 看到这个变量，就在它上面建新库
const postgres = await startPostgres();
const env = { ...process.env, TEST_DATABASE_URL: postgres.url };

// region coverage
console.log('① 在正确的实现上跑，带上覆盖率（节选：8 个错误所在的文件）');
const { stdout } = await run(
  process.execPath,
  ['--test', '--experimental-test-coverage', '--test-coverage-include=solution/src/**', testFile],
  { cwd: lessonDir, env },
);
const mutatedFiles = new Set(MUTANTS.map((mutant) => basename(mutant.file)));
/** 每个文件没执行到的行，来自报告最后一列，如「54-56 60」 */
const uncovered = new Map<string, string>();
let allLines = '';
for (const line of stdout.split('\n').map((text) => text.replace(/^ℹ /, ''))) {
  const cells = line.split('|').map((cell) => cell.trim());
  if (cells[0] === 'all files') allLines = cells[1] ?? '';
  else if (mutatedFiles.has(cells[0] ?? '')) uncovered.set(cells[0]!, cells[4] ?? '');
  else if (cells[0] !== 'file') continue;
  console.log(`   ${line}`);
}
// endregion coverage

// region executed
/** 改错的那一行有没有执行到：按替换原文找到行号，看它在不在「没执行到的行」里 */
function executed(mutant: Mutant): { line: number; hit: boolean } {
  const source = readFileSync(join(lessonDir, 'solution', 'src', mutant.file), 'utf8');
  const line = source.slice(0, source.indexOf(mutant.patches[0]![0])).split('\n').length;
  const ranges = (uncovered.get(basename(mutant.file)) ?? '').split(/\s+/).filter(Boolean);
  const hit = !ranges.some((range) => {
    const [from, to = from] = range.split('-').map(Number);
    return line >= from! && line <= to!;
  });
  return { line, hit };
}
// endregion executed
// endregion coverage

// region mutants
console.log('② 同一套测试换上 8 个错误的实现');
let caught = 0;
let reached = 0;
for (const mutant of MUTANTS) {
  const dir = mkdtempSync(join(tmpdir(), 'lesson-2-18-coverage-'));
  cpSync(join(lessonDir, 'solution'), dir, { recursive: true });
  symlinkSync(
    join(lessonDir, 'node_modules'),
    join(dir, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const file = join(dir, 'src', mutant.file);
  writeFileSync(file, applyPatches(readFileSync(file, 'utf8'), mutant));
  const failed = await run(process.execPath, ['--test', testFile], {
    cwd: lessonDir,
    env: { ...env, IMPL_DIR: dir },
  }).then(
    () => false,
    () => true,
  );
  rmSync(dir, { recursive: true, force: true });
  if (failed) caught += 1;
  const { line, hit } = executed(mutant);
  if (hit) reached += 1;
  const where = `${basename(mutant.file)} 第 ${line} 行${hit ? '执行到了' : '没执行到'}`;
  console.log(`   ${failed ? '✓ 发现了' : '✗ 没发现'}  ${mutant.bug}（${where}）`);
}
console.log(
  `   改错的 ${MUTANTS.length} 行有 ${reached} 行执行到了（全部文件的行覆盖率 ${allLines}%），${MUTANTS.length} 个错误发现了 ${caught} 个`,
);
// endregion mutants

await postgres.stop();
