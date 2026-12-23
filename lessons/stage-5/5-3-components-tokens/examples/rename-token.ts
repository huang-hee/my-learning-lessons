// 模拟一次改名：语义令牌 --muted-text 改成 --text-secondary，只改了 tokens.css
import { readdirSync, readFileSync } from 'node:fs';
import { findTokenProblems } from '../solution/src/token-check.ts';

const folder = new URL('../solution/src/', import.meta.url);
const files = readdirSync(folder)
  .filter((name) => name.endsWith('.css'))
  .map((name) => {
    const css = readFileSync(new URL(name, folder), 'utf8');
    return {
      name,
      css: name === 'tokens.css' ? css.replaceAll('--muted-text', '--text-secondary') : css,
    };
  });

for (const { file, line, token, message } of findTokenProblems(files)) {
  console.log(`${file}:${line} ${token} ${message}`);
}
