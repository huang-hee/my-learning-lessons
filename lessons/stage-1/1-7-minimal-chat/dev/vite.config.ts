import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { chatProxy, idleTimeoutFrom, MOCK_LLM_BASE_URL, usesMockLlm } from './chat-proxy.ts';

// 由 pnpm lesson demo 传入要运行的代码目录（参考答案或 workspace 里自己的代码）；
// 直接运行 vite 时默认用参考答案
const target = process.env.LESSON_TARGET ?? fileURLToPath(new URL('../solution', import.meta.url));

export default defineConfig({
  root: target,
  plugins: [
    react(),
    chatProxy({
      baseUrl: process.env.LLM_BASE_URL ?? MOCK_LLM_BASE_URL,
      apiKey: process.env.LLM_API_KEY,
      model: process.env.LLM_MODEL ?? 'mock',
      // 与 Agent 服务共用 LLM_TIMEOUT_MS，没设置或取值不合理时用 30 秒
      idleTimeoutMs: idleTimeoutFrom(process.env.LLM_TIMEOUT_MS),
      mockLlm: usesMockLlm(process.env),
    }),
  ],
  // workspace 里的代码通过链接使用课程目录的依赖，确保整页只有一份 React
  resolve: { dedupe: ['react', 'react-dom'] },
  clearScreen: false,
});
