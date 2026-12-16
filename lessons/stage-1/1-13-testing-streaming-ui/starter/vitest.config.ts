import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// 在 workspace/1.13 里运行 pnpm exec vitest，边写测试边看结果
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    // 每个测试结束后换回真的 fetch，测试之间不共享假服务
    unstubGlobals: true,
  },
});
