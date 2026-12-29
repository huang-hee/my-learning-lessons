import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type ProxyOptions } from 'vite';
import { localReceiver } from './receiver.ts';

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

const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export default defineConfig(({ command }) => ({
  root: target,
  base: './',
  plugins: [react(), localReceiver()],
  resolve: { dedupe: ['react', 'react-dom'] },
  define: {
    __WORKBENCH_GATEWAY__: JSON.stringify(http ? 'http' : 'demo'),
    // 构建出来的页面默认不上报。有了收集端再打开
    __WORKBENCH_COLLECT__: JSON.stringify(
      command === 'serve' || process.env.WORKBENCH_COLLECT === '1',
    ),
    __WORKBENCH_RELEASE__: JSON.stringify(process.env.WORKBENCH_RELEASE ?? 'dev'),
  },
  server: { host: '127.0.0.1', proxy },
  // 预览构建结果时带上上线要用的内容安全策略，页面违反了会在控制台报错
  preview: { host: '127.0.0.1', proxy, headers: { 'Content-Security-Policy': policy } },
  clearScreen: false,
}));
