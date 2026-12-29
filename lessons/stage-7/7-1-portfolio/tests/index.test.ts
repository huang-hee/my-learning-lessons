import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, test } from 'vitest';
import { PortfolioChecker, REQUIREMENTS } from '../dev/portfolio/checks.ts';
import { cleanCopy } from '../dev/portfolio/clean-copy.ts';
import { readPortfolio } from '../dev/portfolio/manifest.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');

const copy = cleanCopy(target);
afterAll(() => copy.remove());
// 清单写错时，由每条要求各自说明，不让整次判题中断
const checker = new PortfolioChecker(copy, () => readPortfolio(copy.dir));

for (const [name, check] of REQUIREMENTS) {
  test(name, { timeout: 150_000 }, () => check(checker));
}
