import { readRules } from './css-rules.ts';
import type { CssFile } from './css-rules.ts';

// #region contrast
/** 相对亮度：0 是黑，1 是白。颜色写成 #rrggbb */
export function relativeLuminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** 对比度：1 到 21，不取整 */
export function contrastRatio(first: string, second: string): number {
  const [darker = 0, lighter = 0] = [relativeLuminance(first), relativeLuminance(second)].sort(
    (left, right) => left - right,
  );
  return (lighter + 0.05) / (darker + 0.05);
}
// #endregion contrast

export interface TokenProblem {
  file: string;
  line: number;
  token: string;
  message: string;
}

// #region collect-tokens
export function findTokenProblems(files: readonly CssFile[]): TokenProblem[] {
  const rules = readRules(files);
  const defined = new Set<string>();
  const byTheme = new Map<string, Map<string, { file: string; line: number }>>();
  for (const rule of rules) {
    const theme = /^\[data-theme='([\w-]+)'\]$/.exec(rule.selector)?.[1];
    for (const { property, line } of rule.declarations) {
      if (!property.startsWith('--')) continue;
      defined.add(property);
      // 增强对比度那一段只写有变化的几项，不要求和主题一样全
      if (!theme || rule.media !== '') continue;
      const tokens = byTheme.get(theme) ?? new Map<string, { file: string; line: number }>();
      byTheme.set(theme, tokens.set(property, { file: rule.file, line }));
    }
  }

  // #endregion collect-tokens

  // #region find-problems
  const problems: TokenProblem[] = [];
  for (const { file, declarations } of rules) {
    for (const { value, line } of declarations) {
      // var(--x, 备用值) 允许 --x 没有定义
      for (const [, token = ''] of value.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) {
        if (!defined.has(token)) problems.push({ file, line, token, message: '没有定义' });
      }
    }
  }
  for (const [theme, tokens] of byTheme) {
    for (const [other, others] of byTheme) {
      for (const [token, place] of tokens) {
        if (theme !== other && !others.has(token)) {
          problems.push({ ...place, token, message: `${other} 主题里没有定义` });
        }
      }
    }
  }
  return problems;
}
// #endregion find-problems
