// 用法：node examples/check.ts <作品目录>
// 对任意目录做一遍判题里的九项检查，不要求它在 workspace 里
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PortfolioChecker, REQUIREMENTS } from '../dev/portfolio/checks.ts';
import { cleanCopy } from '../dev/portfolio/clean-copy.ts';
import { readPortfolio } from '../dev/portfolio/manifest.ts';
import { PortfolioError } from '../dev/portfolio/report.ts';

const target = process.argv[2];
if (target === undefined || !existsSync(target)) {
  console.error('用法：node examples/check.ts <作品目录>');
  process.exit(2);
}

const copy = cleanCopy(resolve(target));
const checker = new PortfolioChecker(copy, () => readPortfolio(copy.dir));
let passed = 0;
try {
  for (const [name, check] of REQUIREMENTS) {
    try {
      await check(checker);
      passed += 1;
      console.log(`通过：${name}`);
    } catch (error) {
      if (!(error instanceof PortfolioError)) throw error;
      console.log(`没过：${name}\n${error.message.replaceAll(/^/gm, '      ')}`);
    }
  }
} finally {
  copy.remove();
}
console.log(`\n${passed}/${REQUIREMENTS.length} 项通过`);
if (passed < REQUIREMENTS.length) process.exitCode = 1;
