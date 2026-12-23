export interface CssFile {
  name: string;
  css: string;
}

export interface CssRule {
  file: string;
  /** 规则外面的 @media 条件，没有就是空字符串 */
  media: string;
  selector: string;
  declarations: { property: string; value: string; line: number }[];
}

/** 把样式文件拆成一条条规则。只处理本课用到的写法：普通规则和一层 @media */
export function readRules(files: readonly CssFile[]): CssRule[] {
  const rules: CssRule[] = [];
  for (const { name, css } of files) {
    // 注释换成等长的空白，行号才不会错
    const text = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
    let media = '';
    let current: CssRule | null = null;
    let start = 0;
    let line = 1;
    let startLine = 1;
    for (let index = 0; index < text.length; index++) {
      const char = text[index];
      if (char === '\n') line++;
      if (char !== '{' && char !== '}' && char !== ';') {
        if (text.slice(start, index).trim() === '') startLine = line;
        continue;
      }
      const piece = text.slice(start, index).trim();
      start = index + 1;
      if (char === '{') {
        if (piece.startsWith('@')) media = piece;
        else rules.push((current = { file: name, media, selector: piece, declarations: [] }));
        continue;
      }
      const colon = piece.indexOf(':');
      if (current && colon > 0) {
        const property = piece.slice(0, colon).trim();
        current.declarations.push({
          property,
          value: piece.slice(colon + 1).trim(),
          line: startLine,
        });
      }
      if (char === '}') {
        if (current) current = null;
        else media = '';
      }
    }
  }
  return rules;
}

/** 算出某套主题下每个自定义属性的最终取值，var() 逐层换成具体的值 */
export function resolveTokens(
  rules: readonly CssRule[],
  theme: string,
  moreContrast = false,
): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const { selector, media, declarations } of rules) {
    const applies = selector === ':root' || selector === `[data-theme='${theme}']`;
    if (!applies || (media !== '' && !(moreContrast && media.includes('prefers-contrast'))))
      continue;
    for (const { property, value } of declarations) {
      if (property.startsWith('--')) tokens.set(property, value);
    }
  }
  const resolve = (value: string, depth = 0): string =>
    depth > 10
      ? value
      : value.replace(/var\((--[\w-]+)\)/g, (whole, name: string) =>
          tokens.has(name) ? resolve(tokens.get(name)!, depth + 1) : whole,
        );
  return new Map([...tokens].map(([name, value]) => [name, resolve(value)]));
}
