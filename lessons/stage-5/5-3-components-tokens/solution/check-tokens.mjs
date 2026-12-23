// 检查 src/ 下的样式：令牌有没有引用错，每一对颜色的对比度够不够。
// 用法：node check-tokens.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { contrastPairs } from './src/contrast-pairs.ts';
import { readRules, resolveTokens } from './src/css-rules.ts';
import { contrastRatio, findTokenProblems } from './src/token-check.ts';

const folder = new URL('src/', import.meta.url);
const files = readdirSync(folder)
  .filter((name) => name.endsWith('.css'))
  .map((name) => ({ name, css: readFileSync(new URL(name, folder), 'utf8') }));

const problems = findTokenProblems(files);
for (const { file, line, token, message } of problems) {
  console.log(`✗ src/${file}:${line}  ${token} ${message}`);
}

const rules = readRules(files);
let failed = 0;
for (const theme of ['light', 'dark']) {
  const normal = resolveTokens(rules, theme);
  const more = resolveTokens(rules, theme, true);
  console.log(`\n${theme}（括号里是系统打开增强对比度时）`);
  for (const { front, back, min, use } of contrastPairs) {
    const ratio = (tokens) => {
      const [first, second] = [tokens.get(front), tokens.get(back)];
      return first && second ? contrastRatio(first, second) : Number.NaN;
    };
    if (Number.isNaN(ratio(normal))) {
      failed++;
      console.log(`✗ ${front} / ${back}  ${theme} 主题里取不到颜色  ${use}`);
      continue;
    }
    const ok = ratio(normal) >= min && ratio(more) >= min;
    if (!ok) failed++;
    console.log(
      `${ok ? '✓' : '✗'} ${front} / ${back}  ${ratio(normal).toFixed(2)}（${ratio(more).toFixed(2)}）  至少 ${min}  ${use}`,
    );
  }
}

console.log(`\n${problems.length} 处引用问题，${failed} 对颜色不够`);
process.exitCode = problems.length > 0 || failed > 0 ? 1 : 0;
