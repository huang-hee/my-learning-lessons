/** 功能模块还只是应用里的目录时，用 ESLint 规则拦住它们互相导入 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { ESLint as ESLintClass, Linter } from 'eslint';

// region rules
const features = ['session', 'run', 'approval', 'flow', 'extension', 'diagnostics'];

const config = features.map((name): Linter.Config => {
  const others = features.filter((other) => other !== name).join('|');
  const sibling = {
    regex: `^(\\.\\.|@/features)/(.*/)?(${others})(/|$)`,
    message: `${name} 不能用别的功能模块：共同的部分下移到包里，要拼在一起就由 app 传`,
  };
  return {
    files: [`src/features/${name}/**/*.{ts,tsx}`],
    rules: { 'no-restricted-imports': ['error', { patterns: [sibling] }] },
  };
});
// endregion rules

// region try
const samples = [
  ['src/features/run/Timeline.tsx', "import { Canvas } from '../flow/Canvas.tsx';"],
  ['src/features/run/replay/Bar.tsx', "import { Canvas } from '@/features/flow/Canvas.tsx';"],
  ['src/features/run/replay/Bar.tsx', "import { Timeline } from '../Timeline.tsx';"],
  ['src/features/run/Timeline.tsx', "import { project } from '@desk/projection';"],
  ['src/app/routes.tsx', "import { Timeline } from '../features/run/Timeline.tsx';"],
] as const;
// endregion try

// ESLint 装在仓库根目录，本课没有单独声明它
const root = join(import.meta.dirname, '../../../..');
const { ESLint } = createRequire(join(root, 'package.json'))('eslint') as {
  ESLint: typeof ESLintClass;
};
const eslint = new ESLint({
  cwd: import.meta.dirname,
  overrideConfigFile: true,
  overrideConfig: [{ files: ['**/*.{ts,tsx}'] }, ...config],
});
for (const [filePath, code] of samples) {
  const [result] = await eslint.lintText(code, { filePath });
  console.log(`${result?.errorCount ? '拦下' : '放行'} ${filePath}\n     ${code}`);
}
