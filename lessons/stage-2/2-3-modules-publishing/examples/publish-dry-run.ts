// 发布前检查：在临时目录里构建参考答案，再用 npm publish --dry-run 看会发布什么。不会真的发布。
// 在课程目录 lessons/stage-2/2-3-modules-publishing 下运行：node examples/publish-dry-run.ts
import { join } from 'node:path';
import { createWorkspace, run, runBuild } from '../dev/package-probe.ts';

const workspace = createWorkspace(join(import.meta.dirname, '..', 'solution'));
try {
  const built = await runBuild(workspace.packageDir);
  if (!built.ok) throw new Error(built.reason);
  // region dry-run
  const result = await run(
    'npm',
    [
      'publish',
      '--dry-run', // 只列出会做什么，不上传
      '--offline', // 不查询 registry（不加时，--dry-run 也会去查这个包名）
      '--registry=http://127.0.0.1:9', // 再保险：registry 指到本机一个没人监听的端口
      '--ignore-scripts',
      '--no-update-notifier',
      `--cache=${join(workspace.root, 'npm-cache')}`, // 缓存和日志写进临时目录，不碰 ~/.npm
    ],
    workspace.packageDir,
    30_000,
  );
  // endregion dry-run
  console.log(`退出码 ${result.exitCode}`);
  console.log(`${result.stderr}${result.stdout}`.trimEnd());
} finally {
  workspace.cleanup();
}
