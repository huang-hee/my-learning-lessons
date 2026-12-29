import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { apiPlugin } from './api-plugin.ts';

// 由 pnpm lesson demo 传入要运行的代码目录（参考答案或 workspace 里自己的代码）；
// 直接运行 vite 时默认用参考答案
const target = process.env.LESSON_TARGET ?? fileURLToPath(new URL('../solution', import.meta.url));

export default defineConfig({
  root: target,
  plugins: [react(), apiPlugin()],
  // workspace 里的代码通过链接使用课程目录的依赖，确保整页只有一份 React
  resolve: { dedupe: ['react', 'react-dom', '@xyflow/react'] },
  clearScreen: false,
});
