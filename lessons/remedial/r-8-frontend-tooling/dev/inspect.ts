import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  bundleConsumer,
  checkConsumerTypes,
  createWorkspace,
  filesWithReact,
  formatSize,
  importAsConsumer,
  installForConsumer,
  listDist,
  packList,
  PACKAGE_NAME,
  readPackageJson,
  runBuild,
} from './package-probe.ts';

/**
 * pnpm lesson demo R.8：在临时目录里构建一次包，分幕打印产物，看每改一处配置产物怎么变。
 * 不加 --mine 时看参考答案，加了看 workspace/R.8 里自己的包。
 */
const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const workspace = createWorkspace(target);
// 按 Ctrl+C 或被结束时也删掉临时目录，不留下构建产物
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, () => {
    workspace.cleanup();
    process.exit(130);
  });
}
const indent = (lines: readonly string[]) => lines.map((line) => `   ${line}`).join('\n');

try {
  const manifest = readPackageJson(workspace.packageDir);
  console.log(`① 构建：${manifest.scripts?.['build'] ?? '（没有 build 脚本）'}`);
  const built = await runBuild(workspace.packageDir);
  if (!built.ok) {
    console.log(indent(built.reason.split('\n')));
    process.exitCode = 1;
  } else {
    const dist = listDist(workspace.packageDir);
    console.log(indent(dist.map((file) => `${file.path.padEnd(28)} ${formatSize(file.size)}`)));

    const withReact = filesWithReact(workspace.packageDir);
    console.log('② 产物里有没有 React 自己的代码');
    console.log(
      indent(
        withReact.length === 0
          ? ['没有：React 留给使用方提供']
          : withReact.map((file) => `有：${file.path}`),
      ),
    );

    const pack = await packList(workspace.packageDir);
    console.log('③ 发布清单（npm pack --dry-run）');
    console.log(
      indent(
        pack.ok
          ? pack.files.map((file) => `${file.path.padEnd(28)} ${formatSize(file.size)}`)
          : pack.reason.split('\n'),
      ),
    );

    if (pack.ok) {
      installForConsumer(workspace, pack.files);
      const consumer = await importAsConsumer(workspace);
      console.log(`④ 使用方按包名导入 ${PACKAGE_NAME}`);
      console.log(
        indent([
          consumer.importError === undefined
            ? `JS：能导入，导出了 ${consumer.exports?.join('、')}`
            : `JS：导入失败，${consumer.importError}`,
          consumer.cssPath === undefined
            ? `样式：找不到，${consumer.cssError}`
            : `样式：解析到 ${consumer.cssPath.slice(consumer.cssPath.indexOf('node_modules'))}${existsSync(consumer.cssPath) ? '' : '，但没有这个文件'}`,
        ]),
      );
      const types = checkConsumerTypes(workspace);
      console.log(
        indent([
          types.goodErrors.length === 0
            ? `类型：从包里读到 ${types.packageFiles.join('、')}`
            : `类型：${types.goodErrors[0]}`,
        ]),
      );

      if (consumer.importError === undefined) {
        const bundle = await bundleConsumer(workspace);
        console.log('⑤ 使用方只导入 MessageBubble，打包后的代码');
        if (bundle.ok) {
          const kept = bundle.code.includes('mll-typing') ? '还在' : '不在了';
          console.log(
            indent([`共 ${formatSize(Buffer.byteLength(bundle.code))}，TypingIndicator ${kept}`]),
          );
          console.log(indent(bundle.code.trimEnd().split('\n')));
        } else {
          console.log(indent([bundle.reason]));
        }
      }
    }
  }
} finally {
  workspace.cleanup();
}
