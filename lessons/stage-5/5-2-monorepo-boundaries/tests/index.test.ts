import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import { test } from 'vitest';
import { withWorkspace } from '../examples/sandbox.ts';
import type * as BuildModule from '../solution/src/index.ts';
import type * as PlanModule from '../solution/src/plan.ts';
import type * as WorkspaceModule from '../solution/src/workspace.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const { buildWorkspace } = (await import(join(target, 'src/index.ts'))) as typeof BuildModule;
const { planBuild } = (await import(join(target, 'src/plan.ts'))) as typeof PlanModule;
const { assertBoundaries } = (await import(
  join(target, 'src/workspace.ts')
)) as typeof WorkspaceModule;

const policy = '@desk/policy';
const workbench = '@desk/workbench';
const audit = '@desk/audit';

function check(passed: boolean, why: string, expected: string, actual: unknown): void {
  if (!passed) {
    throw new Error(
      `${why}\n期望：${expected}\n实际：${inspect(actual, { breakLength: Infinity })}`,
    );
  }
}

function observed<T>(why: string, expected: string, operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    throw new Error(
      `${why}\n期望：${expected}\n实际：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

function thrown(operation: () => unknown): unknown {
  try {
    operation();
    return undefined;
  } catch (error) {
    return error;
  }
}

function orderOf(graph: Map<string, string[]>): string[] {
  return observed('读取构建顺序时抛出异常', '有向无环图返回完整包名顺序', () => planBuild(graph));
}

function build(root: string): BuildModule.BuildResult[] {
  return observed('执行工作区构建时抛出异常', '执行完所需构建并返回每个包的结果', () =>
    buildWorkspace(root),
  );
}

function runInWorkbench(root: string, script: string): string {
  return execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: join(root, 'packages/workbench'),
    encoding: 'utf8',
    timeout: 5000,
  }).trim();
}

function notice(root: string): string {
  return observed('无法从工作台的公开入口读取通知', '读到构建出的通知', () =>
    runInWorkbench(root, "import { notice } from '@desk/workbench'; console.log(notice);"),
  );
}

function replace(root: string, path: string, before: string, after: string): void {
  const file = join(root, path);
  writeFileSync(file, readFileSync(file, 'utf8').replace(before, after));
}

function rebuilt(results: BuildModule.BuildResult[]): string[] {
  return results.filter(({ status }) => status === 'built').map(({ name }) => name);
}

function observeBuildScripts(root: string) {
  const dir = join(root, 'build');
  const trace = join(dir, 'executed.log');
  mkdirSync(dir, { recursive: true });
  writeFileSync(trace, '');
  for (const relativePath of ['copy-entry.mjs', 'packages/workbench/build.mjs']) {
    const path = join(root, relativePath);
    const traceCode = String.raw`
import { appendFileSync as recordBuild, readFileSync as readManifest } from 'node:fs';
recordBuild('../../build/executed.log', JSON.parse(readManifest('package.json', 'utf8')).name + '\n');
`;
    writeFileSync(path, readFileSync(path, 'utf8') + traceCode);
  }

  return (results: BuildModule.BuildResult[], expected: string[]) => {
    const built = rebuilt(results);
    const executed = readFileSync(trace, 'utf8').split('\n').filter(Boolean);
    writeFileSync(trace, '');
    const names = results.map(({ name }) => name).sort();
    const complete = names.join(',') === [audit, policy, workbench].join(',');
    const valid = results.every(({ status }) => status === 'built' || status === 'cached');
    const expectedNames = [...expected].sort().join(',');
    const correct =
      built.sort().join(',') === expectedNames && executed.sort().join(',') === expectedNames;
    check(
      complete && valid && correct,
      '构建记录和实际执行的脚本对不上',
      `记录三个包，实际重建：${expected.join('、') || '无'}`,
      { results, executed },
    );
  };
}

function buildInFreshProcess(root: string): BuildModule.BuildResult[] {
  const entry = pathToFileURL(join(target, 'src/index.ts')).href;
  return observed('新进程无法复用已有构建', '之前的缓存记录在下一次启动后仍能读取', () => {
    const text = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { buildWorkspace } from ${JSON.stringify(entry)}; console.log(JSON.stringify(buildWorkspace(process.argv[1])));`,
        root,
      ],
      { encoding: 'utf8', timeout: 8000 },
    );
    return JSON.parse(text) as BuildModule.BuildResult[];
  });
}

test('把每个依赖排在使用它的包前，独立包也只安排一次', () => {
  const graph = new Map([
    ['app', ['feature', 'shared']],
    ['feature', ['shared']],
    ['audit', []],
    ['shared', []],
  ]);
  const order = orderOf(graph);
  const once = order.length === graph.size && new Set(order).size === graph.size;
  const known = order.every((name) => graph.has(name));
  const ordered = [...graph].every(([name, dependencies]) =>
    dependencies.every((dependency) => order.indexOf(dependency) < order.indexOf(name)),
  );
  check(
    once && known && ordered,
    '构建计划漏包、重复或把使用方放在依赖前',
    'shared → feature → app，另安排一次 audit',
    order,
  );
});

test('依赖成环时拒绝生成构建计划', () => {
  const graph = new Map([
    ['a', ['b']],
    ['b', ['c']],
    ['c', ['a']],
  ]);
  const withIndependentPackage = new Map<string, string[]>([['independent', []], ...graph]);
  for (const input of [graph, withIndependentPackage]) {
    const error = thrown(() => planBuild(input));
    check(
      error instanceof Error && !(error instanceof RangeError),
      '无法按顺序满足彼此依赖的构建，即使图里还有独立包',
      '抛出错误并中止计划，避免递归耗尽调用栈',
      error ?? '返回了计划',
    );
  }
});

test('空产物时能从公开入口读到第 2 版通知，按包名深层导入失败', () => {
  withWorkspace((root) => {
    build(root);
    const actual = notice(root);
    check(
      actual === '住宿上限：每晚 650 元（travel/expense-policy 第 2 版）',
      '通知应来自政策包公开入口',
      '住宿上限：每晚 650 元（travel/expense-policy 第 2 版）',
      actual,
    );
    const denied = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', "import '@desk/policy/src/index.mjs';"],
      {
        cwd: join(root, 'packages/workbench'),
        encoding: 'utf8',
        timeout: 5000,
      },
    );
    check(
      denied.status !== 0 && denied.stderr?.includes('ERR_PACKAGE_PATH_NOT_EXPORTED'),
      '政策源文件是包内实现',
      '按包名深层导入时报 ERR_PACKAGE_PATH_NOT_EXPORTED',
      denied.stderr,
    );
  });
});

function packages(
  dependent: string,
  dependency: string,
  range: string,
): Map<string, WorkspaceModule.WorkspacePackage> {
  return new Map(
    [policy, workbench, audit].map((name) => [
      name,
      {
        name,
        dir: '',
        dependencies: name === dependent ? { [dependency]: range } : {},
      },
    ]),
  );
}

test('拒绝政策包反向依赖工作台，允许工作台依赖政策包', () => {
  const invalid = thrown(() => assertBoundaries(packages(policy, workbench, 'workspace:*')));
  const valid = thrown(() => assertBoundaries(packages(workbench, policy, 'workspace:*')));
  check(
    invalid instanceof Error && valid === undefined,
    '包之间的依赖方向没有正确约束',
    '只拒绝政策包反向依赖工作台',
    { invalid, valid },
  );
});

test('内部依赖必须声明 workspace:*，构建前拒绝未允许的依赖方向', () => {
  const registry = thrown(() => assertBoundaries(packages(workbench, policy, '*')));
  const unknown = thrown(() => assertBoundaries(packages(workbench, '@desk/typo', 'workspace:*')));
  check(
    registry instanceof Error && unknown instanceof Error,
    '可能解析到课程之外的包或接受不存在的依赖',
    '普通 * 和未知包都报错',
    { registry, unknown },
  );

  withWorkspace((root) => {
    const manifestPath = join(root, 'packages/audit/package.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    manifest['dependencies'] = { [policy]: 'workspace:*' };
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const error = thrown(() => buildWorkspace(root));
    const built = ['audit', 'policy', 'workbench'].filter((name) =>
      existsSync(join(root, 'packages', name, 'dist/index.mjs')),
    );
    check(
      error instanceof Error && built.length === 0,
      '审计包依赖政策包不会成环，但违反允许的依赖方向',
      '构建入口在生成产物前拒绝这条边',
      { error: error ?? '返回了构建结果', built },
    );
  });
});

test('输入和产物未变时跳过三个包，共用构建脚本更新时重建三个包', () => {
  withWorkspace((root) => {
    const verify = observeBuildScripts(root);
    verify(build(root), [audit, policy, workbench]);
    verify(buildInFreshProcess(root), []);
    appendFileSync(
      join(root, 'copy-entry.mjs'),
      `
import { readFileSync, writeFileSync } from 'node:fs';
const outputPath = 'dist/index.mjs';
const output = readFileSync(outputPath, 'utf8');
writeFileSync(outputPath, output.replace('nightlyLimit: 650', 'nightlyLimit: 720'));
`,
    );
    verify(buildInFreshProcess(root), [audit, policy, workbench]);
    const actual = notice(root);
    check(
      actual.includes('720 元'),
      '共用构建脚本改了政策产物，工作台需要读到新产物',
      '通知显示每晚 720 元',
      actual,
    );
  });
});

test('只改政策版本和金额时，重建政策包与工作台，通知读到 710 元', () => {
  withWorkspace((root) => {
    const verify = observeBuildScripts(root);
    verify(build(root), [audit, policy, workbench]);
    replace(
      root,
      'packages/policy/src/index.mjs',
      'version: 2, nightlyLimit: 650',
      'version: 3, nightlyLimit: 710',
    );
    verify(build(root), [policy, workbench]);
    const actual = notice(root);
    check(
      actual === '住宿上限：每晚 710 元（travel/expense-policy 第 3 版）',
      '只重建源包会留下旧通知',
      '住宿上限：每晚 710 元（travel/expense-policy 第 3 版）',
      actual,
    );
  });
});

test('只改审计源码时，仅重建审计，工作台继续复用原通知', () => {
  withWorkspace((root) => {
    const verify = observeBuildScripts(root);
    const path = 'packages/audit/src/index.mjs';
    verify(build(root), [audit, policy, workbench]);
    replace(root, path, '差旅核对', '住宿核对');
    verify(build(root), [audit]);
    const label = readFileSync(join(root, 'packages/audit/dist/index.mjs'), 'utf8');
    check(
      label.includes('住宿核对') && notice(root).includes('650 元'),
      '审计包的变化没有进入自己的产物，或影响了工作台',
      '审计产物含住宿核对，通知仍显示每晚 650 元',
      label,
    );
  });
});

test('产物缺失或内容被修改时重新执行对应的构建', () => {
  withWorkspace((root) => {
    const verify = observeBuildScripts(root);
    verify(build(root), [audit, policy, workbench]);
    const outputPath = 'packages/workbench/dist/index.mjs';
    rmSync(join(root, outputPath));
    verify(build(root), [workbench]);
    const actual = notice(root);
    check(
      actual.includes('650 元'),
      '被清理的产物没有恢复',
      '工作台入口再次读到 650 元通知',
      actual,
    );

    replace(root, outputPath, '650 元', '999 元');
    verify(build(root), [workbench]);
    const restored = notice(root);
    check(restored === actual, '产物还在，内容已和缓存记录不一致', actual, restored);
  });
});
