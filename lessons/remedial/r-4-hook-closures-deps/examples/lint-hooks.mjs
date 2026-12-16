// 用 eslint-plugin-react-hooks 的推荐规则检查 Hook，列出 ESLint 能发现、发现不了的问题。
// 在课程目录 lessons/remedial/r-4-hook-closures-deps 下运行：
//   node examples/lint-hooks.mjs                       检查起始代码和 examples/lint-cases/
//   node examples/lint-hooks.mjs ../../../workspace/R.4/src   检查自己的代码

import { readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const lessonDir = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = resolve(lessonDir, '../../..');
const dirs =
  process.argv.length > 2 ? process.argv.slice(2) : ['starter/src', 'examples/lint-cases'];
const files = dirs.flatMap((dir) => {
  const absolute = resolve(lessonDir, dir);
  return readdirSync(absolute)
    .filter((name) => /\.tsx?$/.test(name) && !['App.tsx', 'main.tsx'].includes(name))
    .map((name) => join(absolute, name));
});

// region config
const eslint = new ESLint({
  // 以仓库根为基准，workspace/ 里的文件也在检查范围内
  cwd: repoRoot,
  // 只用下面这份配置，不读仓库的 eslint.config.js：workspace/ 在仓库的检查范围之外
  overrideConfigFile: true,
  overrideConfig: [
    { files: ['**/*.{ts,tsx}'], languageOptions: { parser: tseslint.parser } },
    { files: ['**/*.{ts,tsx}'], ...reactHooks.configs.flat['recommended-latest'] },
  ],
  // 忽略文件里的 eslint-disable 注释：起始代码用它们跳过仓库的检查，这里要看到原本的提示
  allowInlineConfig: false,
  ignore: false,
});
// endregion config

for (const result of await eslint.lintFiles(files)) {
  const name = relative(lessonDir, result.filePath);
  if (result.messages.length === 0) {
    console.log(`${name}：没有提示`);
    continue;
  }
  console.log(`${name}：`);
  for (const message of result.messages) {
    const level = message.severity === 2 ? '错误' : '警告';
    const text = message.message.split('\n')[0];
    console.log(`   第 ${message.line} 行 ${level} ${message.ruleId}：${text}`);
  }
}
