// pnpm lesson demo 2.3：构建、打包一次，再从使用方的角度看这个包。--mine 时看自己的代码。
// 和判题用的是同一套检查，构建产物和压缩包只出现在临时目录里。
import { writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { build, type Rolldown } from 'vite';
import {
  checkConsumerTypes,
  createWorkspace,
  formatSize,
  installTarball,
  listFiles,
  packTarball,
  PACKAGE_NAME,
  readPackageJson,
  runBuild,
  runConsumer,
  type Attempt,
  type ConsumerReport,
  type ResolvedEntry,
  type Workspace,
} from './package-probe.ts';

const target = process.env['LESSON_TARGET'];
if (target === undefined) {
  console.error('没有拿到要检查的目录：请用 pnpm lesson demo 2.3 运行');
  process.exit(2);
}

const workspace = createWorkspace(target);
try {
  process.exitCode = await inspect(workspace);
} finally {
  workspace.cleanup();
}

function pad(text: string, width: number): string {
  // 中文按两个字符宽对齐
  const length = [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x7f ? 2 : 1), 0);
  return text + ' '.repeat(Math.max(1, width - length));
}

function showError(result: Attempt<unknown>): string {
  return `${result.error?.code ?? ''} ${result.error?.message ?? ''}`.trim();
}

function where(result: Attempt<ResolvedEntry>): string {
  return result.ok && result.value !== undefined
    ? `${result.value.path}（${result.value.format}）`
    : `失败：${showError(result)}`;
}

function showRuntime(title: string, report: ConsumerReport | { failed: string }): void {
  console.log(title);
  if ('failed' in report) {
    console.log(`   ${report.failed}`);
    return;
  }
  console.log(
    `   import  → ${where(report.esmResolve)}${report.esm.ok ? '' : `，加载失败：${showError(report.esm)}`}`,
  );
  console.log(
    `   require → ${where(report.cjsResolve)}${report.cjs.ok ? '' : `，加载失败：${showError(report.cjs)}`}`,
  );
  if (report.shared === undefined) return;
  const { sameClass, instanceOfImported, importStats, requireStats } = report.shared;
  console.log(
    `   同一个 RetryError 类：${sameClass ? '是' : '否'}；require 抛出的错误 instanceof import 的类：${instanceOfImported}`,
  );
  console.log(`   import 读到的统计  ${JSON.stringify(importStats)}`);
  console.log(`   require 读到的统计 ${JSON.stringify(requireStats)}`);
}

async function inspect(workspace: Workspace): Promise<number> {
  const manifest = readPackageJson(workspace.packageDir);
  console.log(`① 构建：${manifest.scripts?.['build'] ?? '（package.json 里没有 build 脚本）'}`);
  const built = await runBuild(workspace.packageDir);
  if (!built.ok) {
    console.log(`   ${built.reason.replaceAll('\n', '\n   ')}`);
    return 1;
  }
  for (const file of listFiles(join(workspace.packageDir, 'dist'), workspace.packageDir)) {
    console.log(`   ${pad(file.path, 28)}${formatSize(file.size)}`);
  }

  console.log('② 压缩包里的文件（npm pack）');
  const pack = await packTarball(workspace);
  if (!pack.ok) {
    console.log(`   ${pack.reason.replaceAll('\n', '\n   ')}`);
    return 1;
  }
  for (const file of pack.files) console.log(`   ${pad(file.path, 28)}${formatSize(file.size)}`);
  installTarball(workspace, pack.tarball);

  const [modern, legacy] = await Promise.all([
    runConsumer(workspace, true),
    runConsumer(workspace, false),
  ]);
  showRuntime(
    '③ 使用方用 import 和 require 各加载一次（这台机器的 Node，有 require(esm)）',
    modern,
  );
  showRuntime('④ 同样的使用方，加上 --no-require-module 关掉 require(esm)', legacy);

  console.log('⑤ 子路径和内部文件（这台机器的 Node）');
  if (!('failed' in modern)) {
    const ok = (result: Attempt<unknown>) =>
      result.ok ? '能导入' : `导入不了（${result.error?.code}）`;
    console.log(`   ${pad(`import ${PACKAGE_NAME}/backoff`, 48)}${ok(modern.subpathImport)}`);
    console.log(`   ${pad(`require ${PACKAGE_NAME}/backoff`, 48)}${ok(modern.subpathRequire)}`);
    for (const { specifier, how, result } of modern.internals) {
      console.log(`   ${pad(`${how} ${specifier}`, 48)}${ok(result)}`);
    }
  }

  console.log('⑥ 使用方的 TypeScript 按包名拿类型');
  for (const item of checkConsumerTypes(workspace)) {
    const verdict =
      item.goodErrors.length > 0
        ? `报错：${item.goodErrors.join('；')}`
        : item.wrongErrors.length > 0
          ? '类型正确（写错参数会报错）'
          : '没有报错，但写错参数也不报错：类型是 any';
    console.log(`   ${pad(item.label, 34)}${verdict}`);
    console.log(`   ${pad('', 34)}读到：${item.packageFiles.join('、') || '没有'}`);
  }

  console.log('⑦ 使用方用 Vite 打包（不在判题范围内）：打进来的是哪个构建');
  console.log(`   ${await bundledFiles(workspace)}`);
  return 0;
}

/** 用 Vite 打包一个只 import retry 的使用方，看打进来的是包里的哪些文件 */
async function bundledFiles(workspace: Workspace): Promise<string> {
  const entry = join(workspace.consumerDir, 'bundle-entry.js');
  writeFileSync(entry, `import { retry } from '${PACKAGE_NAME}';\nexport default retry;\n`);
  try {
    const result = await build({
      root: workspace.consumerDir,
      configFile: false,
      logLevel: 'silent',
      build: { write: false, minify: false, lib: { entry, formats: ['es'] } },
    });
    const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[];
    const files = outputs
      .flatMap((output) => output.output)
      .flatMap((chunk) => (chunk.type === 'chunk' ? chunk.moduleIds : []))
      .filter((id) => id.startsWith(workspace.installedDir + sep))
      .map((id) => relative(workspace.installedDir, id).split(sep).join('/'));
    return files.join('、') || '没有打进包里的文件';
  } catch (error) {
    return `打包失败：${error instanceof Error ? error.message.split('\n')[0] : String(error)}`;
  }
}
