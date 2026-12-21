import { spawnSync } from 'node:child_process';
import {
  cpSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseGoCases } from './reporters/go.ts';

const OMIT = new Set(['.git', 'node_modules', 'target', 'vendor']);

function copy(source: string, destination: string): void {
  cpSync(source, destination, {
    recursive: true,
    filter(path) {
      if (path !== source && OMIT.has(basename(path))) return false;
      const entry = lstatSync(path);
      return entry.isFile() || entry.isDirectory();
    },
  });
}

function runGo(stage: string, cacheDir: string): { code: number | null; stdout: string } {
  const result = spawnSync('go', ['test', '-json', './...'], {
    cwd: stage,
    encoding: 'utf8',
    env: { ...process.env, GO111MODULE: 'on', GOCACHE: cacheDir },
  });
  return { code: result.status, stdout: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

function main(): number {
  const [targetArg, testsArg, reportArg] = process.argv.slice(2);
  if (!targetArg || !testsArg || !reportArg) {
    throw new Error('Go 判题需要 {target}、{tests} 和 {report} 三个路径');
  }
  const target = realpathSync(targetArg);
  const tests = realpathSync(testsArg);
  const reportPath = resolve(reportArg);
  const cases = parseGoCases(readFileSync(join(tests, 'cases.json'), 'utf8'));
  if (!statSync(join(target, 'go.mod'), { throwIfNoEntry: false })?.isFile())
    throw new Error(`缺少 Go 模块文件：${join(target, 'go.mod')}`);
  const grade = join(tests, 'grade_test.go');
  if (!statSync(grade, { throwIfNoEntry: false })?.isFile())
    throw new Error(`缺少 Go 判题测试文件：${grade}`);

  const runDir = realpathSync(mkdtempSync(join(dirname(reportPath), 'go-')));
  const stage = join(runDir, 'target');
  try {
    copy(target, stage);
    // Go 的同包测试必须和被测源码位于同一个目录。放进 target/tests 会
    // 变成另一个导入路径，package main 等测试就无法访问根包的实现。
    copy(grade, join(stage, 'grade_test.go'));
    const result = runGo(stage, join(runDir, 'cache'));
    writeFileSync(
      reportPath,
      JSON.stringify({ cases, code: result.code, stdout: result.stdout, target }),
    );
    return result.code === 0 ? 0 : 1;
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
}

try {
  process.exitCode = main();
} catch (error) {
  process.stderr.write(
    `Go 判题未能启动或完成：${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
