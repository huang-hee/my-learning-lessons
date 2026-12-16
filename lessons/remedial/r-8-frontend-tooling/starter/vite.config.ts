import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// region config
// 和普通的 React 应用一样：vite build 把 index.html 演示页构建成一个网站
export default defineConfig({
  plugins: [react()],
});
// endregion config
