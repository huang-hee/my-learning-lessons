import { join } from 'node:path';
import { afterAll, beforeAll, test } from 'vitest';
import {
  checkConsumerTypes,
  createWorkspace,
  installTarball,
  packTarball,
  PACKAGE_NAME,
  readPackageJson,
  runBuild,
  runConsumer,
  unwantedFiles,
  type Attempt,
  type BuildResult,
  type ConsumerReport,
  type PackageJson,
  type PackResult,
  type ResolvedEntry,
  type TypeCase,
  type Workspace,
} from '../dev/package-probe.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');

/**
 * 判题要真的构建、打包一次：复制到临时目录、运行包自己的 build 脚本、npm pack 打出压缩包、解给一个假的使用方，
 * 再用两个真实的 Node 子进程（一个正常、一个关掉 require(esm)）和 TypeScript 从使用方的角度检查。
 * 所有用例共用这一次构建。
 */
let workspace: Workspace | undefined;
let manifest: PackageJson = {};
let built: BuildResult = { ok: false, reason: '构建没有开始' };
let pack: PackResult | undefined;
let modern: ConsumerReport | { failed: string } | undefined;
let legacy: ConsumerReport | { failed: string } | undefined;
let types: TypeCase[] = [];

beforeAll(async () => {
  workspace = createWorkspace(target);
  manifest = readPackageJson(workspace.packageDir);
  built = await runBuild(workspace.packageDir);
  if (!built.ok) return;
  pack = await packTarball(workspace);
  if (!pack.ok) return;
  installTarball(workspace, pack.tarball);
  [modern, legacy] = await Promise.all([
    runConsumer(workspace, true),
    runConsumer(workspace, false),
  ]);
  types = checkConsumerTypes(workspace);
}, 120_000);

afterAll(() => workspace?.cleanup());

/** 没满足时抛出「说明 / 期望 / 实际」三段，判题输出按这个格式拆开显示 */
function fail(message: string, expected: string, actual: string): never {
  throw new Error([message, `期望：${expected}`, `实际：${actual}`].join('\n'));
}

/** 构建或打包没成功时，所有要求都没法检查，统一给出同一段说明 */
function requirePack(): PackResult & { ok: true } {
  if (!built.ok) fail(`没法检查：${built.reason}`, '构建成功', '构建失败');
  if (pack === undefined || !pack.ok) {
    fail(
      `没法检查：${pack?.ok === false ? pack.reason : '没有打出压缩包'}`,
      'npm pack 能打出压缩包',
      '失败',
    );
  }
  return pack;
}

/** exports（没有 exports 时是 main 和 types）里写的、不带通配符的文件路径，相对包根目录 */
function entryTargets(value: unknown): string[] {
  if (typeof value === 'string') {
    return value.startsWith('./') && !value.includes('*') ? [value.slice(2)] : [];
  }
  if (value === null || typeof value !== 'object') return [];
  return Object.values(value).flatMap(entryTargets);
}

/**
 * 入口写的文件不在压缩包里时，导入、类型几条要求会一起失败。先统一指出这一个原因，免得各条给出不同的说明。
 * 最常见的是 build 先运行 tsc 再运行 vite build：Vite 默认先清空 dist，tsc 刚输出的文件被删掉了。
 */
function requireEntries(): void {
  const { files } = requirePack();
  const packed = new Set(files.map((file) => file.path));
  const declared =
    manifest.exports === undefined
      ? entryTargets([manifest.main, manifest.types])
      : entryTargets(manifest.exports);
  const missing = [...new Set(declared)].filter((path) => !packed.has(path));
  if (missing.length === 0) return;
  const dist = files.filter((file) => file.path.startsWith('dist/')).map((file) => file.path);
  const cleared =
    missing.some((path) => /\.(js|d\.ts)$/.test(path)) &&
    dist.every((path) => path.endsWith('.cjs'))
      ? '压缩包的 dist 里只剩 .cjs：build 先运行 tsc、再运行 vite build 时，Vite 默认先清空 dist，tsc 输出的 .js 和 .d.ts 被删掉了，在 vite.config.ts 里写 emptyOutDir: false。'
      : '';
  fail(
    `入口写的文件不在压缩包里，使用方按包名导入时找不到它们。${cleared}检查 exports 写的路径、构建产物和 files 是否对得上`,
    `压缩包里有 ${missing.join('、')}`,
    `压缩包的 dist 里只有：${dist.join('、') || '没有文件'}`,
  );
}

/** 使用方脚本的结果；checkEntries 为 false 时不先检查入口文件（内部文件那条和入口无关） */
function requireConsumer(
  report: ConsumerReport | { failed: string } | undefined,
  checkEntries = true,
): ConsumerReport {
  if (checkEntries) requireEntries();
  else requirePack();
  if (report === undefined) fail('没法检查：使用方的脚本没有运行', '运行', '没有运行');
  if ('failed' in report) fail(`没法检查：${report.failed}`, '使用方的脚本正常结束', '异常结束');
  return report;
}

/** 说明里交代 package.json 现在怎么写的入口，是一句完整的话 */
function entryDescription(): string {
  if (manifest.exports !== undefined) return `现在 exports 是 ${JSON.stringify(manifest.exports)}`;
  if (manifest.main !== undefined) return `现在没有 exports，main 指向 ${manifest.main}`;
  return '现在没有 exports，也没有 main';
}

function errorText(result: Attempt<unknown>): string {
  return result.error === undefined
    ? '（没有错误信息）'
    : `${result.error.code === undefined ? '' : `${result.error.code}：`}${result.error.message}`;
}

function where(result: Attempt<ResolvedEntry>): string {
  return result.ok && result.value !== undefined
    ? `${result.value.path}（${result.value.format}）`
    : `解析失败（${errorText(result)}）`;
}

/** 按报错推断最可能的原因，给出下一步改哪里 */
function explainLoadError(result: Attempt<unknown>, how: 'import' | 'require'): string {
  const code = result.error?.code;
  if (code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') {
    return `exports 里没有使用方按包名 ${how} 时能匹配的条件，或者没有 "." 这一项`;
  }
  if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') {
    return '入口指向的文件不在压缩包里：检查 exports（或 main）写的路径和构建产物、files 是否对得上';
  }
  if (code === 'ERR_REQUIRE_ASYNC_MODULE') {
    return 'require 加载的 ESM 里有顶层 await，require(esm) 不支持，去掉顶层 await';
  }
  if (
    code === 'ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING' ||
    code === 'ERR_UNKNOWN_FILE_EXTENSION'
  ) {
    return '入口指向了 src 里的 TypeScript 源码：Node 不替 node_modules 里的包去掉类型，入口要指向构建好的 JS';
  }
  return '使用方只拿得到压缩包里的文件，入口要指向构建好的 JS';
}

function checkLoad(report: ConsumerReport, how: 'import' | 'require'): void {
  const result = how === 'import' ? report.esm : report.cjs;
  const statement =
    how === 'import' ? `import { retry } from '${PACKAGE_NAME}'` : `require('${PACKAGE_NAME}')`;
  if (!result.ok) {
    fail(
      `使用方写 ${statement} 失败：${explainLoadError(result, how)}。${entryDescription()}`,
      '能加载，retry 第二次成功并返回 "ok"',
      errorText(result),
    );
  }
  if (result.value?.value !== 'ok') {
    fail(
      `${statement} 能加载，但 retry 没有返回任务的结果`,
      'retry 第二次成功并返回 "ok"',
      `${JSON.stringify(result.value?.value)}，导出的名字是 ${result.value?.exports.join('、')}`,
    );
  }
}

test(`ESM 使用方能 import ${PACKAGE_NAME} 并完成一次重试`, () => {
  checkLoad(requireConsumer(modern), 'import');
});

test(`CommonJS 使用方能 require ${PACKAGE_NAME} 并完成一次重试`, () => {
  checkLoad(requireConsumer(modern), 'require');
});

test(`子路径 ${PACKAGE_NAME}/backoff 用 import 和 require 都能导入`, () => {
  const report = requireConsumer(modern);
  const broken = [
    { how: 'import', result: report.subpathImport },
    { how: 'require', result: report.subpathRequire },
  ].filter(({ result }) => !(result.ok && result.value === 'function'));
  if (broken.length === 0) return;
  const reason =
    manifest.exports === undefined
      ? `没有 exports 时，${PACKAGE_NAME}/backoff 对应包根目录下的 backoff 文件，包里没有它（构建产物在 dist 里）。在 exports 里加一项 "./backoff"，指向构建好的文件`
      : broken.some(({ result }) => result.error?.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED')
        ? `有 exports 时只有列出的子路径能导入，exports 里没有 "./backoff"，或者它的条件不覆盖 ${broken.map(({ how }) => how).join('、')}`
        : `"./backoff" 指向的文件不在压缩包里，或者导出里没有 exponential`;
  fail(
    `${reason}。${entryDescription()}`,
    '两种方式都能导入，拿到 exponential 函数',
    broken.map(({ how, result }) => `${how}：${errorText(result)}`).join('；'),
  );
});

test('没列在 exports 里的内部文件导入不了', () => {
  const report = requireConsumer(modern, false);
  const leaked = report.internals.filter(({ result }) => result.ok);
  if (leaked.length === 0) return;
  const specifiers = [...new Set(leaked.map(({ specifier }) => specifier))];
  const reason =
    manifest.exports === undefined
      ? '没有 exports 时，包里的任何文件都能按路径直接导入。使用方一旦依赖了 dist 里的某个文件，你挪动、改名它就会弄坏别人的代码。写上 exports，只列出公开的入口'
      : '这些路径被 exports 放出来了：通配的子路径（如 "./*"）会把 dist 里所有文件都公开，要么逐个列出公开的入口，要么用 null 排除内部目录';
  fail(
    reason,
    `${specifiers.join('、')} 都报 ERR_PACKAGE_PATH_NOT_EXPORTED`,
    `能导入：${leaked.map(({ specifier, how }) => `${how} ${specifier}`).join('；')}`,
  );
});

function stats(value: unknown): string {
  return JSON.stringify(value);
}

test('import 和 require 加载的是同一份 ESM 构建：同一个类、同一份统计', () => {
  const report = requireConsumer(modern);
  if (!(report.esm.ok && report.cjs.ok) || report.shared === undefined) {
    fail(
      `import 或 require 还不能用，先满足「ESM 使用方能 import ${PACKAGE_NAME} 并完成一次重试」和「CommonJS 使用方能 require ${PACKAGE_NAME} 并完成一次重试」`,
      '两种方式都能加载',
      `import：${report.esm.ok ? '能加载' : errorText(report.esm)}；require：${report.cjs.ok ? '能加载' : errorText(report.cjs)}`,
    );
  }
  const shared = report.shared;
  if (!shared.sameClass || stats(shared.importStats) !== stats(shared.requireStats)) {
    fail(
      '同一个包在进程里被加载了两份：import 和 require 各自落到一个文件，各有一个 RetryError 类、一份统计。require 那边抛出的 RetryError，用 import 拿到的类做 instanceof 判断是 false，统计也各记各的。新版 Node 里让两种方式落到同一个 ESM 文件（module-sync 条件，或者只发 ESM）',
      'RetryError 是同一个类，统计是同一份',
      `import 解析到 ${where(report.esmResolve)}，require 解析到 ${where(report.cjsResolve)}；同一个类：${shared.sameClass ? '是' : '否'}；instanceof：${shared.instanceOfImported}；import 那份统计 ${stats(shared.importStats)}，require 那份 ${stats(shared.requireStats)}`,
    );
  }
  const commonjs = [
    { how: 'import', result: report.esmResolve },
    { how: 'require', result: report.cjsResolve },
  ].filter(({ result }) => result.value?.format !== 'ESM');
  if (commonjs.length > 0) {
    fail(
      '状态是同一份，但新版 Node 用上的是 CommonJS 构建。新版 Node 有 require(esm)，ESM 构建能同时给 import 和 require 用，CommonJS 那份只该留给没有 require(esm) 的 Node。default 写在了 module-sync 前面（条件按书写顺序匹配，default 什么情况都匹配，后面的永远轮不到），或者 import、require 都指向了 CommonJS，都会这样',
      '新版 Node 里 import 和 require 都加载 ESM 构建',
      `${commonjs.map(({ how, result }) => `${how} 解析到 ${where(result)}`).join('；')}。${entryDescription()}`,
    );
  }
});

test('关掉 require(esm) 的 Node 里，import 和 require 也都能用，而且还是同一份', () => {
  const current = requireConsumer(modern);
  if (!(current.esm.ok && current.cjs.ok)) {
    fail(
      `正常的 Node 里 import 或 require 还不能用，先满足「ESM 使用方能 import ${PACKAGE_NAME} 并完成一次重试」和「CommonJS 使用方能 require ${PACKAGE_NAME} 并完成一次重试」`,
      '正常的 Node 里两种方式都能加载',
      `import：${current.esm.ok ? '能加载' : errorText(current.esm)}；require：${current.cjs.ok ? '能加载' : errorText(current.cjs)}`,
    );
  }
  // 子路径在正常的 Node 里就导入不了时，由「子路径……都能导入」那条报，这里不重复
  const subpathReady = current.subpathImport.ok && current.subpathRequire.ok;
  const report = requireConsumer(legacy);
  const problems: string[] = [];
  for (const [how, result] of [
    ['import', report.esm],
    ['require', report.cjs],
    ...(subpathReady
      ? ([
          ['import 子路径', report.subpathImport],
          ['require 子路径', report.subpathRequire],
        ] as const)
      : []),
  ] as const) {
    if (!result.ok) problems.push(`${how}：${errorText(result)}`);
  }
  if (problems.length > 0) {
    const esmOnly = [report.cjs, report.subpathRequire].some(
      (result) => result.error?.code === 'ERR_REQUIRE_ESM',
    );
    fail(
      esmOnly
        ? 'Node 22.12、20.19 之前没有 require(esm)，用 --no-require-module 关掉它时，require 只能加载 CommonJS 文件，现在 require 落到了 ESM 构建上。要再构建一份 CommonJS，并让 require 在这种 Node 里落到它上面（module-sync 在这种 Node 里不生效，会往后匹配）'
        : `关掉 require(esm) 后有的加载方式失败了。${entryDescription()}`,
      subpathReady ? 'import、require 和两个子路径都能加载' : 'import、require 都能加载',
      problems.join('；'),
    );
  }
  const shared = report.shared;
  if (shared === undefined) fail('没法比较两边是不是同一份', '两边都能加载', '没有结果');
  if (!shared.sameClass || stats(shared.importStats) !== stats(shared.requireStats)) {
    fail(
      '关掉 require(esm) 后，import 和 require 落到了两个文件，双包隐患又出现了。在这种 Node 里 module-sync 不生效，要让两种方式都退到同一份 CommonJS 构建：别给 import 单独写一项指向 ESM',
      'RetryError 是同一个类，统计是同一份',
      `import 解析到 ${where(report.esmResolve)}，require 解析到 ${where(report.cjsResolve)}；同一个类：${shared.sameClass ? '是' : '否'}；import 那份统计 ${stats(shared.importStats)}，require 那份 ${stats(shared.requireStats)}`,
    );
  }
  if (report.esm.value?.value !== 'ok' || report.cjs.value?.value !== 'ok') {
    fail(
      '能加载，但 retry 没有返回任务的结果',
      'import、require 拿到的 retry 都返回 "ok"',
      `import：${JSON.stringify(report.esm.value?.value)}；require：${JSON.stringify(report.cjs.value?.value)}`,
    );
  }
});

test('TypeScript 在 nodenext（ESM 和 CommonJS 文件）和 bundler 解析下都拿到正确的类型', () => {
  requireEntries();
  const declarations = pack?.ok === true ? pack.files.filter((f) => f.path.endsWith('.d.ts')) : [];
  for (const item of types) {
    if (item.goodErrors.length > 0) {
      const missingSubpath = item.goodErrors.some((error) =>
        error.includes(`'${PACKAGE_NAME}/backoff'`),
      );
      fail(
        `${item.label}里按包名导入时 TypeScript 报错。${
          declarations.length === 0
            ? '压缩包里没有任何 .d.ts，类型声明没有生成或没有打进去'
            : missingSubpath
              ? manifest.exports === undefined
                ? `找不到 ${PACKAGE_NAME}/backoff 的类型：没有 exports 时，TypeScript 和 Node 一样到包根目录下找 backoff，那里没有文件。在 exports 里加上 "./backoff"，带上 types 条件`
                : `找不到 ${PACKAGE_NAME}/backoff 的类型：exports 里的每个子路径都要带上 types 条件`
              : 'TypeScript 按 exports 找不到类型声明：每个入口的 types 条件要指向压缩包里的 .d.ts'
        }。${entryDescription()}`,
        '正确的用法没有类型错误',
        `${item.goodErrors.join('；')}（编译器从包里读到：${item.packageFiles.join('、') || '没有'}）`,
      );
    }
    if (item.wrongErrors.length === 0) {
      fail(
        `${item.label}里把 retries 写成字符串 '3' 也没有报错：使用方拿到的类型是 any，类型声明没有生效`,
        '写错参数类型时有类型错误',
        '没有报错',
      );
    }
  }
});

test('npm pack 打出的压缩包里只有构建产物，没有源码、测试和配置', () => {
  const { files } = requirePack();
  const leaked = unwantedFiles(files);
  if (leaked.length > 0) {
    fail(
      '压缩包里有不该发布的文件：源码、测试和配置对使用方没用，只会让包变大，还可能带出不想公开的内容。用 package.json 的 files 只列出 dist',
      '压缩包里没有 src/、test/、tsconfig*.json、vite.config.ts',
      leaked.map((file) => file.path).join('、'),
    );
  }
  if (!files.some((file) => file.path.startsWith('dist/'))) {
    fail('压缩包里没有构建产物', '有 dist/ 下的文件', files.map((file) => file.path).join('、'));
  }
});
