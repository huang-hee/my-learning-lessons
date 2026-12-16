import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { agentBackend } from '@mll/lesson-kit/vite-agent';
import { defineConfig } from 'vite';
import { networkSwitch } from './network-switch.ts';

// 由 pnpm lesson demo 传入要运行的代码目录（参考答案或 workspace 里自己的代码）；
// 直接运行 vite 时默认用参考答案
const target = process.env.LESSON_TARGET ?? fileURLToPath(new URL('../solution', import.meta.url));

export default defineConfig({
  root: target,
  // 启动 Agent 服务作为后端，页面的 /v1/* 转发过去并补上密钥；模型用 pnpm lesson demo 启动的模拟模型。
  // networkSwitch 排在 agentBackend 前面，先拦下请求，才能模拟断网
  plugins: [react(), networkSwitch(), agentBackend()],
  // workspace 里的代码通过链接使用课程目录的依赖，确保整页只有一份 React
  resolve: { dedupe: ['react', 'react-dom'] },
  clearScreen: false,
});
