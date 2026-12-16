import { fileURLToPath } from 'node:url';
import { defineConfig, searchForWorkspaceRoot } from 'vite';

// 由 pnpm lesson demo 传入要运行的代码目录（参考答案或 workspace 里自己的代码）；
// 直接运行 vite 时默认用参考答案
const target = process.env.LESSON_TARGET ?? fileURLToPath(new URL('../solution', import.meta.url));

export default defineConfig({
  // 示例页本身放在 dev/page，学习者不用改；页面通过 @target 引用被运行的代码
  root: fileURLToPath(new URL('page', import.meta.url)),
  resolve: { alias: { '@target': `${target}/src` } },
  server: {
    // workspace 里的代码不在课程目录下，要显式允许读取
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), target] },
  },
  clearScreen: false,
});
