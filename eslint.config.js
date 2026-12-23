import js from '@eslint/js';
import { fileURLToPath } from 'node:url';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default defineConfig(
  // ESLint 默认不读 .gitignore：直接引用它，生成物、依赖和本地目录只在一处维护
  includeIgnoreFile(fileURLToPath(new URL('.gitignore', import.meta.url))),
  // 错误实现故意写错；其他正确写法在原位置不属于任何 tsconfig，由 scripts/lint 叠到参考答案上检查
  { ignores: ['lessons/**/wrong/**', 'lessons/**/correct/**'] },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  // 站点、主应用和课程里的 React 代码都检查 Hooks，包括写在 .ts 文件里的自定义 Hook
  {
    files: ['site/**/*.{ts,tsx}', 'projects/stage12/web/**/*.{ts,tsx}', 'lessons/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat['recommended-latest']],
    languageOptions: {
      globals: globals.browser,
    },
  },
  // 自测课的起始代码故意漏写依赖；写成行内注释等于告诉学习者问题在哪一行，所以在这里关掉
  {
    files: ['lessons/stage-0/0-4-react-self-check/starter/**'],
    rules: { 'react-hooks/exhaustive-deps': 'off' },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    ignores: ['lessons/stage-8/**/web/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: globals.node,
    },
  },
  // Tauri 的页面脚本在 WebView 中运行，打包和启动脚本仍使用 Node 环境。
  {
    files: ['lessons/stage-8/**/web/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: globals.browser,
    },
  },
);
