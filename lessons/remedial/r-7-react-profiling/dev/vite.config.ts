import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// 由 pnpm lesson demo 传入要运行的代码目录（参考答案或 workspace 里自己的代码）；
// 直接运行 vite 时默认用参考答案
const target = process.env.LESSON_TARGET ?? fileURLToPath(new URL('../solution', import.meta.url));
// 生产构建用哪一种 react-dom：production（默认）或 profiling，由 dev/production-build.ts 设置
const reactBuild = process.env.REACT_BUILD === 'profiling' ? 'profiling' : 'production';

export default defineConfig({
  root: target,
  plugins: [react()],
  resolve: {
    // workspace 里的代码通过链接使用课程目录的依赖，确保整页只有一份 React
    dedupe: ['react', 'react-dom'],
    // region profiling-alias
    // profiling 构建：把 react-dom/client 换成 react-dom/profiling，生产构建里 onRender 才会被调用。
    // 只替换完全等于 react-dom/client 的导入，react-dom 的其他入口不受影响
    alias:
      reactBuild === 'profiling'
        ? [{ find: /^react-dom\/client$/, replacement: 'react-dom/profiling' }]
        : [],
    // endregion profiling-alias
  },
  define: {
    // 示例页的面板据此显示当前是哪一种构建
    'import.meta.env.VITE_REACT_BUILD': JSON.stringify(reactBuild),
  },
  build: {
    // 产物放在课程目录里（已被 .gitignore 忽略），不写进参考答案或 workspace
    outDir: fileURLToPath(new URL(`./dist/${reactBuild}`, import.meta.url)),
    emptyOutDir: true,
  },
  clearScreen: false,
});
