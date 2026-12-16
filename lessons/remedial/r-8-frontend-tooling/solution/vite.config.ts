import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// region config
export default defineConfig({
  plugins: [react()],
  build: {
    // 库模式：入口不再是 index.html，而是要导出给使用方的模块；样式单独作为一个入口
    lib: { entry: ['src/index.ts', 'src/styles.css'], formats: ['es'] },
    // 库模式默认把所有样式合成一个文件、不允许样式作入口，打开它才能单独输出 styles.css
    cssCodeSplit: true,
    rolldownOptions: {
      // React 由使用方提供，不打进产物
      external: ['react', 'react/jsx-runtime'],
      // 每个源文件输出成一个文件，使用方的打包工具才能整个丢掉没用到的组件
      output: { preserveModules: true, preserveModulesRoot: 'src' },
    },
  },
});
// endregion config
