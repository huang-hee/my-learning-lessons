import { defineConfig } from 'vite';

// 只负责 CommonJS 那一份：ESM 和类型声明已经由 tsc 输出到 dist
export default defineConfig({
  build: {
    lib: {
      // 每个对外的入口各输出一份
      entry: { index: 'src/index.ts', backoff: 'src/backoff.ts' },
      formats: ['cjs'],
      fileName: (_format, entryName) => `${entryName}.cjs`,
    },
    // 默认会先清空 dist，把 tsc 刚输出的文件删掉
    emptyOutDir: false,
    minify: false,
    rolldownOptions: {
      // 和 ESM 那份一样按源文件拆开，产物好对照
      output: { preserveModules: true, preserveModulesRoot: 'src' },
    },
  },
});
