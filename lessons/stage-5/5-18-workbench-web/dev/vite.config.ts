import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type ProxyOptions } from 'vite';

const target = process.env.LESSON_TARGET ?? fileURLToPath(new URL('../solution', import.meta.url));
const http = process.env.WORKBENCH_KB_HTTP === '1';
const port = Number(process.env.WORKBENCH_KB_PORT ?? '4120');

if (http && (!Number.isInteger(port) || port < 1 || port > 65535)) {
  throw new Error('WORKBENCH_KB_PORT 必须是 1 到 65535 的端口号');
}

const proxy: Record<string, ProxyOptions> = http
  ? {
      '^/v1/knowledge-bases/': {
        target: `http://127.0.0.1:${port}`,
        // 4.20 的公开本地教学身份，仅在代理请求时添加。
        configure(proxyServer) {
          proxyServer.on('proxyReq', (request) => {
            request.setHeader('Authorization', 'Bearer demo-travel-reader');
          });
        },
      },
    }
  : {};

export default defineConfig({
  root: target,
  base: './',
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  define: { __WORKBENCH_GATEWAY__: JSON.stringify(http ? 'http' : 'demo') },
  server: { host: '127.0.0.1', proxy },
  preview: { host: '127.0.0.1', proxy },
  clearScreen: false,
});
