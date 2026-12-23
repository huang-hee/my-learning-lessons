import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import type { ESLint as ESLintClass, Linter } from 'eslint';
import { test } from 'vitest';
import { withWorkspace } from '../examples/sandbox.ts';
import type * as BuildModule from '../solution/src/index.ts';
import type * as PlanModule from '../solution/src/plan.ts';
import type * as WorkspaceModule from '../solution/src/workspace.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const { buildWorkspace } = (await import(join(target, 'src/index.ts'))) as typeof BuildModule;
const { planBuild } = (await import(join(target, 'src/plan.ts'))) as typeof PlanModule;
const { assertBoundaries, readWorkspace } = (await import(
  join(target, 'src/workspace.ts')
)) as typeof WorkspaceModule;
const { default: boundaries } = (await import(join(target, 'eslint.boundaries.mjs'))) as {
  default: Linter.Config[];
};
// ESLint 装在仓库根目录，本课没有单独声明它
const { ESLint } = createRequire(join(import.meta.dirname, '../../../../package.json'))(
  'eslint',
) as {
  ESLint: typeof ESLintClass;
};

/** 指到学习者文件里第一处匹配的行；写法变了找不到时只说文件名 */
function lineOf(file: string, pattern: RegExp): string {
  const path = join(target, file);
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split('\n') : [];
  const index = lines.findIndex((line) => pattern.test(line));
  return index < 0 ? file : `${file} 第 ${index + 1} 行`;
}
const at = (file: string, name: string) =>
  `${lineOf(file, new RegExp(`\\b(function|const|let)\\s+${name}\\b`))} ${name}`;
const inPlan = at('src/plan.ts', 'planBuild');
const inRules = at('src/workspace.ts', 'assertBoundaries');
const inKey = at('src/cache.ts', 'taskKey');
const inBuild = at('src/index.ts', 'buildWorkspace');
const inLint = lineOf('eslint.boundaries.mjs', /^export default/);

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

/** 说明里只写「报错 xxx」，不带调用栈 */
const outcome = (error: unknown) =>
  error instanceof Error ? `报错「${error.message.split('\n')[0]}」` : '没有报错';

function orderOf(graph: Map<string, string[]>): string[] {
  return observed(`${inPlan}：读取构建顺序时抛出异常`, '有向无环图返回完整包名顺序', () =>
    planBuild(graph),
  );
}

function build(root: string): BuildModule.BuildResult[] {
  return observed(`${inBuild}：执行工作区构建时抛出异常`, '执行完所需构建并返回每个包的结果', () =>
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

  return (scene: string, results: BuildModule.BuildResult[], expected: string[], where = inKey) => {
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
      `${where}：${scene}，重建的包不对`,
      `返回三个包的记录，实际重建：${expected.join('、') || '无'}`,
      { 返回: results.map(({ name, status }) => `${name} ${status}`), 实际执行: executed },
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
    `${inPlan}：构建计划漏包、重复或把使用方放在依赖前`,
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
      `${inPlan}：无法按顺序满足彼此依赖的构建，即使图里还有独立包`,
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
  check(
    invalid instanceof Error,
    `${inRules}：政策包声明依赖工作台`,
    '抛出错误，方向反了',
    outcome(invalid),
  );
  const valid = thrown(() => assertBoundaries(packages(workbench, policy, 'workspace:*')));
  check(
    valid === undefined,
    `${inRules}：工作台声明依赖政策包`,
    '没有报错，这是唯一允许的方向',
    outcome(valid),
  );
});

test('四种依赖字段里的内部依赖都要写 workspace:*，构建前拒绝未允许的依赖方向', () => {
  const registry = thrown(() => assertBoundaries(packages(workbench, policy, '*')));
  const unknown = thrown(() => assertBoundaries(packages(workbench, '@desk/typo', 'workspace:*')));
  check(
    registry instanceof Error,
    `${inRules}：工作台对政策包的版本范围写成 *，没写 workspace:*`,
    '抛出错误，否则可能装到注册表里的同名包',
    outcome(registry),
  );
  check(
    unknown instanceof Error,
    `${inRules}：工作台依赖了工作区里没有的 @desk/typo`,
    '抛出错误',
    outcome(unknown),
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
      `${inRules}：审计包依赖政策包不会成环，但违反允许的依赖方向`,
      '构建入口在生成产物前拒绝这条边',
      `${outcome(error)}，已经生成产物的包：${built.join('、') || '无'}`,
    );
  });

  const inRead = at('src/workspace.ts', 'internalDependencies');
  for (const field of ['devDependencies', 'peerDependencies', 'optionalDependencies']) {
    withWorkspace((root) => {
      const manifestPath = join(root, 'packages/policy/package.json');
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      manifest[field] = { [workbench]: 'workspace:*', typescript: '^6.0.0' };
      writeFileSync(manifestPath, JSON.stringify(manifest));
      const edges = Object.keys(
        observed(`${inRead}：读取工作区时抛出异常`, '返回三个包', () => readWorkspace(root)).get(
          policy,
        )?.dependencies ?? {},
      );
      check(
        edges.length === 1 && edges[0] === workbench,
        `${inRead}：政策包在 ${field} 里写了 ${workbench} 和 typescript`,
        `政策包的内部依赖是 ${workbench}，第三方包不算边`,
        edges,
      );
      const error = thrown(() => buildWorkspace(root));
      check(
        error instanceof Error && !existsSync(join(root, 'packages/policy/dist/index.mjs')),
        `${inRules}：政策包在 ${field} 里反向依赖工作台`,
        '构建入口在生成产物前拒绝',
        `${outcome(error)}，${existsSync(join(root, 'packages/policy/dist/index.mjs')) ? '政策包已经构建' : '还没有构建任何包'}`,
      );
    });
  }
});

test('输入和产物未变时跳过三个包，共用构建脚本更新时重建三个包', () => {
  withWorkspace((root) => {
    const verify = observeBuildScripts(root);
    verify('第一次构建', build(root), [audit, policy, workbench]);
    verify('什么都没改就再构建一次', buildInFreshProcess(root), []);
    appendFileSync(
      join(root, 'copy-entry.mjs'),
      `
import { readFileSync, writeFileSync } from 'node:fs';
const outputPath = 'dist/index.mjs';
const output = readFileSync(outputPath, 'utf8');
writeFileSync(outputPath, output.replace('nightlyLimit: 650', 'nightlyLimit: 720'));
`,
    );
    verify('只改了共用的 copy-entry.mjs', buildInFreshProcess(root), [audit, policy, workbench]);
    const actual = notice(root);
    check(
      actual.includes('720 元'),
      `${inKey}：共用构建脚本改了政策产物，工作台需要读到新产物`,
      '通知显示每晚 720 元',
      actual,
    );
  });
});

test('只改政策时重建政策包与工作台，只改审计时仅重建审计', () => {
  withWorkspace((root) => {
    const verify = observeBuildScripts(root);
    verify('第一次构建', build(root), [audit, policy, workbench]);
    replace(
      root,
      'packages/policy/src/index.mjs',
      'version: 2, nightlyLimit: 650',
      'version: 3, nightlyLimit: 710',
    );
    verify('只改了政策源码', build(root), [policy, workbench]);
    const actual = notice(root);
    check(
      actual === '住宿上限：每晚 710 元（travel/expense-policy 第 3 版）',
      `${inKey}：只重建源包会留下旧通知`,
      '住宿上限：每晚 710 元（travel/expense-policy 第 3 版）',
      actual,
    );
    // 接着只改审计
    const path = 'packages/audit/src/index.mjs';
    replace(root, path, '差旅核对', '住宿核对');
    verify('只改了审计源码', build(root), [audit]);
    const label = readFileSync(join(root, 'packages/audit/dist/index.mjs'), 'utf8');
    check(
      label.includes('住宿核对') && notice(root) === actual,
      `${inKey}：审计包的变化没有进入自己的产物，或影响了工作台`,
      '审计产物含住宿核对，工作台通知不变',
      label,
    );
  });
});

test('锁文件、包清单和 Node 版本变化时，重建受影响的包', () => {
  withWorkspace((root) => {
    const verify = observeBuildScripts(root);
    const edit = (path: string, text: string) => appendFileSync(join(root, path), text);
    verify('第一次构建', build(root), [audit, policy, workbench]);
    edit('pnpm-lock.yaml', '\n# 依赖的解析结果变了\n');
    verify('只改了 pnpm-lock.yaml', build(root), [audit, policy, workbench]);
    edit('pnpm-workspace.yaml', '\n# 工作区配置变了\n');
    verify('只改了 pnpm-workspace.yaml', build(root), [audit, policy, workbench]);
    edit('package.json', '\n');
    verify('只改了根目录的 package.json', build(root), [audit, policy, workbench]);
    edit('packages/audit/package.json', '\n');
    verify('只改了审计的 package.json', build(root), [audit]);
    edit('packages/policy/package.json', '\n');
    verify('只改了政策的 package.json', build(root), [policy, workbench]);
    edit('packages/workbench/build.mjs', '\n');
    verify('只改了工作台的 build.mjs', build(root), [workbench]);

    const { version, versions } = process;
    const pretend = (current: string) => {
      const all = { ...versions, node: current.slice(1) };
      Object.defineProperty(process, 'version', { value: current, configurable: true });
      Object.defineProperty(process, 'versions', { value: all, configurable: true });
    };
    pretend('v99.0.0');
    try {
      verify('换了一个 Node 版本', build(root), [audit, policy, workbench]);
    } finally {
      pretend(version);
    }
  });
});

/** 用学习者的规则检查一段代码，返回规则报出的说明 */
async function lint(
  file: string,
  code: string,
): Promise<{ line: number; severity: number; message: string }[]> {
  const eslint = new ESLint({
    cwd: join(import.meta.dirname, '../examples/workbench'),
    overrideConfigFile: true,
    overrideConfig: boundaries,
  });
  const why = `${inLint}：用这份配置检查 ${file} 时 ESLint 报错`;
  try {
    const [result] = await eslint.lintText(code, { filePath: file });
    const fatal = result?.messages.find((message) => message.fatal === true);
    if (fatal) throw new Error(fatal.message);
    return result?.messages ?? [];
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${why}\n期望：配置能被 ESLint 读取\n实际：${reason}`, { cause: error });
  }
}

async function checkImports(
  cases: readonly [file: string, code: string, rejected: boolean][],
): Promise<void> {
  for (const [file, code, rejected] of cases) {
    const messages = await lint(file, code);
    const level = messages.some(({ severity }) => severity === 2) ? '报错' : '只有警告';
    check(
      messages.some(({ severity }) => severity === 2) === rejected,
      `${inLint}：${file} 里写 ${code}`,
      rejected ? 'ESLint 报错（错误级别）' : 'ESLint 不报错',
      messages.length > 0 ? `${level}：${messages[0]?.message}` : '没有报错',
    );
  }
}

test('ESLint 拒绝反方向的导入，工作台导入政策的公开入口不受影响', async () => {
  await checkImports([
    ['packages/workbench/build.mjs', "import { getPolicy } from '@desk/policy';", false],
    ['packages/workbench/src/index.mjs', "export { getPolicy } from '@desk/policy';", false],
    ['packages/policy/src/index.mjs', "import { notice } from '@desk/workbench';", true],
    ['packages/policy/src/index.mjs', "export * from '@desk/audit';", true],
    ['packages/audit/src/index.mjs', "import { getPolicy } from '@desk/policy';", true],
    ['packages/audit/src/index.mjs', "import { notice } from '@desk/workbench';", true],
    ['packages/workbench/src/index.mjs', "import { auditLabel } from '@desk/audit';", true],
  ]);
});

test('ESLint 拒绝深层导入和跨包相对路径，包内相对导入不受影响', async () => {
  await checkImports([
    ['packages/workbench/build.mjs', "import { draftNotice } from './src/index.mjs';", false],
    ['packages/workbench/src/ui/card.mjs', "import { money } from '../money.mjs';", false],
    ['packages/policy/src/index.mjs', "import { readFileSync } from 'node:fs';", false],
    ['packages/workbench/src/index.mjs', "import '@desk/policy/src/index.mjs';", true],
    ['packages/workbench/src/index.mjs', "import '@desk/policy/dist/index.mjs';", true],
    ['packages/workbench/src/index.mjs', "import '@desk/policy/src/notice.mjs';", true],
    ['packages/workbench/build.mjs', "import '@desk/policy/dist/rules/hotel.mjs';", true],
    ['packages/workbench/src/ui/card.mjs', "import '../../../policy/src/rules/hotel.mjs';", true],
    ['packages/workbench/src/index.mjs', "import '../../policy/src/index.mjs';", true],
    ['packages/workbench/build.mjs', "import '../policy/src/index.mjs';", true],
    ['packages/audit/src/index.mjs', "import '../../policy/src/index.mjs';", true],
    ['packages/audit/src/index.mjs', "import '@desk/policy/src/index.mjs';", true],
    ['packages/policy/src/index.mjs', "import '../../workbench/src/index.mjs';", true],
    ['packages/policy/src/index.mjs', "import '@desk/workbench/src/index.mjs';", true],
  ]);
});

test('产物缺失或内容被修改时重新执行对应的构建', () => {
  withWorkspace((root) => {
    const verify = observeBuildScripts(root);
    verify('第一次构建', build(root), [audit, policy, workbench]);
    const outputPath = 'packages/workbench/dist/index.mjs';
    rmSync(join(root, outputPath));
    verify('删掉了工作台的 dist/index.mjs', build(root), [workbench], inBuild);
    const actual = notice(root);
    check(
      actual.includes('650 元'),
      `${inBuild}：被清理的产物没有恢复`,
      '工作台入口再次读到 650 元通知',
      actual,
    );

    replace(root, outputPath, '650 元', '999 元');
    verify('手工改了工作台的 dist/index.mjs', build(root), [workbench], inBuild);
    const restored = notice(root);
    check(restored === actual, `${inBuild}：产物还在，内容已和缓存记录不一致`, actual, restored);
  });
});
