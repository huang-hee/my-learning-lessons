import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// region config
export default defineConfig({
  plugins: [react()],
  build: {
    // 库模式：入口不再是 index.html，而是要导出给使用方的模块
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'index' },
    rolldownOptions: {
      // React 由使用方提供，不打进产物
      external: ['react', 'react/jsx-runtime'],
    },
  },
});
// endregion config
