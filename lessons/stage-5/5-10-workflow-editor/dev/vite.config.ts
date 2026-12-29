import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// 由 pnpm lesson demo 传入要运行的代码目录（参考答案或 workspace 里自己的代码）；
// 直接运行 vite 时默认用参考答案
const target = process.env.LESSON_TARGET ?? fileURLToPath(new URL('../solution', import.meta.url));

// 每次保存代码都整页刷新。快捷键和自动存草稿是打开页面时接到 store 上的，
// 热更新换了新的 store，它们还连着旧的
const reloadPage: Plugin = {
  name: 'reload-page',
  hotUpdate() {
    this.environment.hot.send({ type: 'full-reload' });
    return [];
  },
};

export default defineConfig({
  root: target,
  plugins: [react(), reloadPage],
  // workspace 里的代码通过链接使用课程目录的依赖，确保整页只有一份 React
  resolve: { dedupe: ['react', 'react-dom'] },
  clearScreen: false,
});
