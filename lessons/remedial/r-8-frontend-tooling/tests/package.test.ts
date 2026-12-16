import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { afterAll, beforeAll, test } from 'vitest';
import {
  bundleConsumer,
  checkConsumerTypes,
  createWorkspace,
  describeFiles,
  filesWithReact,
  formatSize,
  importAsConsumer,
  installForConsumer,
  listDist,
  packList,
  PACKAGE_NAME,
  readPackageJson,
  runBuild,
  type BuildResult,
  type BundleResult,
  type ConsumerImport,
  type PackResult,
  type PackageJson,
  type TypeReport,
  type Workspace,
} from '../dev/package-probe.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');

/**
 * 判题要真的构建一次：复制到临时目录、运行包自己的 build 脚本、列出发布清单、装给一个假的使用方。
 * 构建和 TypeScript 检查各要一两秒，所以整节判题要几秒钟；所有用例共用这一次构建。
 */
let workspace: Workspace | undefined;
let manifest: PackageJson = {};
let built: BuildResult = { ok: false, reason: '构建没有开始' };
let pack: PackResult | undefined;
let consumer: ConsumerImport | undefined;
let types: TypeReport | undefined;
let bundle: BundleResult | undefined;

beforeAll(async () => {
  workspace = createWorkspace(target);
  manifest = readPackageJson(workspace.packageDir);
  built = await runBuild(workspace.packageDir);
  if (!built.ok) return;
  pack = await packList(workspace.packageDir);
  if (!pack.ok) return;
  installForConsumer(workspace, pack.files);
  consumer = await importAsConsumer(workspace);
  types = checkConsumerTypes(workspace);
  bundle = await bundleConsumer(workspace);
}, 120_000);

afterAll(() => workspace?.cleanup());

/** 没满足时抛出「说明 / 期望 / 实际」三段，判题输出按这个格式拆开显示 */
function fail(message: string, expected: string, actual: string): never {
  throw new Error([message, `期望：${expected}`, `实际：${actual}`].join('\n'));
}

function oneLine(lines: readonly string[]): string {
  return lines.join('；');
}

/** 构建或打包没成功时，依赖它的要求都没法检查，统一给出同一段说明 */
function requireBuild(): { workspace: Workspace; files: PackResult & { ok: true } } {
  if (!built.ok) fail(`没法检查：${built.reason}`, '构建成功', '构建失败');
  if (pack === undefined || !pack.ok) {
    fail(
      `没法检查：${pack?.ok === false ? pack.reason : '没有列出发布清单'}`,
      '能列出发布清单',
      '失败',
    );
  }
  return { workspace: workspace!, files: pack };
}

/** 说明里交代 package.json 现在怎么写的入口，是一句完整的话 */
function entryDescription(): string {
  if (manifest.exports !== undefined) return `现在 exports 是 ${JSON.stringify(manifest.exports)}`;
  if (manifest.main !== undefined) return `现在没有 exports，main 指向 ${manifest.main}`;
  return '现在没有 exports，也没有 main';
}

/**
 * 页面上有两份 React 时的报错：组件里的 Hook 找不到当前渲染的 React。
 * 能导入、一渲染就出错，根子在产物里打进了 React，不在 exports
 */
function isDuplicateReact(error: string): boolean {
  return /Invalid hook call|Cannot read properties of null \(reading 'use/.test(error);
}

const DUPLICATE_REACT =
  '渲染组件时报错，这是页面上有两份 React 的典型表现：产物里自带一份，使用方又装了一份。先满足「构建产物里没有打进 React」';

/** 使用方导入失败时，后面几条要求都先指向「能按包名导入」这一条 */
function requireImport(): ConsumerImport {
  requireBuild();
  if (consumer?.importError !== undefined) {
    fail(
      isDuplicateReact(consumer.importError)
        ? DUPLICATE_REACT
        : `使用方没法导入 ${PACKAGE_NAME}，先满足「使用方能按包名导入组件并渲染」`,
      '能导入并渲染',
      consumer.importError,
    );
  }
  return consumer!;
}

test('构建产物里没有打进 React', () => {
  if (!built.ok) fail(`没法检查：${built.reason}`, '构建成功', '构建失败');
  const dist = listDist(workspace!.packageDir);
  if (!dist.some((file) => file.path.endsWith('.js'))) {
    fail('构建完 dist 里没有 JS 文件', 'dist 里有构建出的 JS', oneLine(dist.map((f) => f.path)));
  }
  const withReact = filesWithReact(workspace!.packageDir);
  if (withReact.length > 0) {
    fail(
      'React 被打进了构建产物：使用方自己也装了 React，页面上就会有两份，组件里的 Hook 会报 Invalid hook call，体积也白白变大。React 要留给使用方提供：库模式下把 react 和 react/jsx-runtime 都列进 external',
      'dist 里的 JS 不包含 React 自己的代码',
      `这些文件里有 React 的代码：${oneLine(describeFiles(withReact).split('\n'))}`,
    );
  }
});

test('React 由使用方提供：写在 peerDependencies，不在 dependencies', () => {
  const inDependencies = ['react', 'react-dom'].filter(
    (name) => manifest.dependencies?.[name] !== undefined,
  );
  if (inDependencies.length > 0) {
    fail(
      'dependencies 里的包会跟着这个包一起装给使用方，React 写在这里，使用方可能装出第二份 React。React 要写进 peerDependencies（由使用方提供），开发时自己用的那份写进 devDependencies',
      'dependencies 里没有 react、react-dom',
      `dependencies 里有 ${inDependencies.join('、')}`,
    );
  }
  if (manifest.peerDependencies?.['react'] === undefined) {
    fail(
      'peerDependencies 里没有 react：使用方不知道这个包要配哪个版本的 React',
      'peerDependencies 里写上 react 的版本范围，如 ^19.0.0',
      `peerDependencies 是 ${JSON.stringify(manifest.peerDependencies ?? {})}`,
    );
  }
});

/** 按报错推断最可能的原因，给出下一步改哪里 */
function explainImportError(error: string): string {
  if (/Stripping types|\.tsx?["']?\s*$|ERR_UNKNOWN_FILE_EXTENSION/.test(error)) {
    return '入口指向了 src 里的 TypeScript 源码：使用方的 Node 和打包工具不会替你编译 node_modules 里的源码，入口要指向构建好的 JS';
  }
  if (/require/.test(error) && /react/.test(error)) {
    return '产物里打进了 React 的 CommonJS 代码，它在使用方那里调用 require 失败，先满足「构建产物里没有打进 React」';
  }
  if (/ERR_MODULE_NOT_FOUND|Cannot find/.test(error)) {
    return '入口指向的文件不在发布清单里：检查 exports 的路径和 files 是否对得上';
  }
  return '使用方只拿得到发布清单里的文件，入口要指向构建好的 JS';
}

test('使用方能按包名导入组件并渲染', () => {
  requireBuild();
  if (consumer?.importError !== undefined && isDuplicateReact(consumer.importError)) {
    fail(DUPLICATE_REACT, '能导入并渲染', consumer.importError);
  }
  if (consumer?.importError !== undefined) {
    fail(
      `使用方 import '${PACKAGE_NAME}' 失败：${explainImportError(consumer.importError)}。${entryDescription()}`,
      '能导入',
      consumer.importError,
    );
  }
  const exported = consumer?.exports ?? [];
  if (!(exported.includes('MessageBubble') && exported.includes('TypingIndicator'))) {
    fail('导入后拿不到两个组件', '有 MessageBubble 和 TypingIndicator', exported.join('、'));
  }
  if (!(consumer?.html ?? '').includes('你好')) {
    fail('渲染出的 HTML 里没有消息正文', '包含「你好」', consumer?.html ?? '（空）');
  }
});

test('使用方能按包名拿到组件的类型', () => {
  requireImport();
  const report = types!;
  const declared = report.packageFiles.join('、') || '没有';
  const packed = pack?.ok === true ? pack.files.filter((file) => file.path.endsWith('.d.ts')) : [];
  const reason =
    packed.length === 0
      ? '发布清单里没有任何 .d.ts：类型声明没有生成，或者生成后又被删掉了（vite build 开始时会清空 dist）'
      : `发布清单里的类型声明是 ${packed.map((file) => file.path).join('、')}，使用方按 exports 找不到它们`;
  if (report.goodErrors.length > 0) {
    fail(
      `使用方按包名导入组件时 TypeScript 报错。${reason}。${entryDescription()}；编译器从包里读到的文件：${declared}`,
      '正确的用法没有类型错误',
      oneLine(report.goodErrors),
    );
  }
  if (report.wrongErrors.length === 0) {
    fail(
      '把 role 写成不存在的 "robot" 也没有报错：使用方拿到的组件类型是 any，类型声明没有生效',
      '写错属性时有类型错误',
      '没有报错',
    );
  }
});

test(`样式能从 ${PACKAGE_NAME}/styles.css 导入`, () => {
  requireBuild();
  if (consumer?.cssError !== undefined || consumer?.cssPath === undefined) {
    fail(
      `使用方写 import '${PACKAGE_NAME}/styles.css' 时找不到文件。有 exports 时，没列在里面的路径一律不让导入，样式也要单独写一项。${entryDescription()}`,
      '能解析到发布清单里的样式文件',
      consumer?.cssError ?? '没有解析到',
    );
  }
  const cssPath = consumer.cssPath;
  if (!existsSync(cssPath)) {
    const installed = relative(workspace!.consumerDir, cssPath).split(sep).join('/');
    fail(
      manifest.exports === undefined
        ? `没有 exports 时，${PACKAGE_NAME}/styles.css 对应包根目录下的 styles.css，包里没有这个文件。用 exports 把这个路径指到构建出的样式文件`
        : 'exports 里写了样式文件的路径，但这个文件不在发布清单里，使用方拿不到',
      '路径指向的文件存在',
      `${installed} 不存在`,
    );
  }
  const css = readFileSync(cssPath, 'utf8');
  if (!(css.includes('.mll-bubble') && css.includes('.mll-typing'))) {
    fail(
      '解析到的样式文件里没有组件的样式',
      '包含 .mll-bubble 和 .mll-typing',
      css.slice(0, 120) || '空文件',
    );
  }
});

test('发布清单里只有构建产物，没有源码、测试和配置', () => {
  const { files } = requireBuild();
  const leaked = files.files.filter(
    (file) =>
      file.path.startsWith('src/') ||
      file.path.startsWith('demo/') ||
      /\.test\.[jt]sx?$/.test(file.path) ||
      /^(vite\.config\.ts|index\.html|tsconfig(\.\w+)?\.json)$/.test(file.path),
  );
  if (leaked.length > 0) {
    fail(
      'npm pack 的清单里有不该发布的文件：源码、测试、演示页和配置对使用方没用，只会让包变大，还可能带出不想公开的内容。用 package.json 的 files 列出要发布的目录',
      '清单里没有 src/、demo/、测试文件和配置文件',
      oneLine(describeFiles(leaked).split('\n')),
    );
  }
  if (!files.files.some((file) => file.path.startsWith('dist/'))) {
    fail(
      '发布清单里没有构建产物',
      '有 dist/ 下的文件',
      oneLine(files.files.map((file) => file.path)),
    );
  }
});

test('使用方只导入一个组件时，没用到的组件不进它的产物', () => {
  requireImport();
  if (bundle === undefined || !bundle.ok) {
    fail('使用方打包失败', '打包成功', bundle?.ok === false ? bundle.reason : '没有打包');
  }
  if (!bundle.code.includes('mll-bubble')) {
    fail('使用方的产物里没有 MessageBubble', '产物里有 mll-bubble', '没有');
  }
  if (bundle.code.includes('mll-typing')) {
    // 产物已经按组件拆开（有单独的 TypingIndicator.js），只差 sideEffects 的承诺
    const split = listDist(workspace!.packageDir).some((file) =>
      /(^|\/)TypingIndicator\.[cm]?js$/.test(file.path),
    );
    const declared = manifest.sideEffects !== undefined && manifest.sideEffects !== true;
    fail(
      split && !declared
        ? '使用方只导入了 MessageBubble，打包后却还带着 TypingIndicator。产物已经按组件拆成了单独的文件，缺的是 package.json 的 sideEffects：没有它，打包工具不敢整个丢掉没用到的 TypingIndicator.js，里面的 memo(...) 调用可能有副作用'
        : '使用方只导入了 MessageBubble，打包后却还带着 TypingIndicator。TypingIndicator 是 memo(...) 的调用结果，打包工具不能确定这次调用没有副作用，它和 MessageBubble 在同一个文件里时只能保留。让每个组件单独输出成一个文件，再用 sideEffects 告诉打包工具没用到的文件可以整个丢掉',
      '产物里没有 TypingIndicator（mll-typing）',
      `产物 ${formatSize(Buffer.byteLength(bundle.code))}，其中有 TypingIndicator 的代码`,
    );
  }
});
