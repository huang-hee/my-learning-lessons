// #region typed-token
export const semanticTokens = ['ink', 'paper', 'surface', 'muted-text', 'error-text'] as const;
type SemanticToken = (typeof semanticTokens)[number];

/** 在 TS 里引用令牌只能走这个函数，名字写错编译不过 */
export function token(name: SemanticToken): string {
  return `var(--${name})`;
}

export const chartAxis = { stroke: token('muted-text') };

// @ts-expect-error 令牌改名或删掉以后，用到旧名字的每一处都会报错
export const chartLabel = { fill: token('text-muted') };
// #endregion typed-token
