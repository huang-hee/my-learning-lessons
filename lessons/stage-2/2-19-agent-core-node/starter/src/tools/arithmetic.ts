import { ToolError } from './types.ts';

// region 四则运算解析器
/**
 * 递归下降解析四则运算，不用 eval：表达式来自模型，可能被提示注入操纵，
 * 交给语言自带的求值功能等于允许执行任意代码。
 *
 * 文法（优先级从低到高）：
 *   expression = term (("+" | "-") term)*
 *   term       = factor (("*" | "/") factor)*
 *   factor     = ("+" | "-") factor | number | "(" expression ")"
 */
export function evaluate(source: string): number {
  const parser = new Parser(source);
  const value = parser.parseExpression();
  parser.expectEnd();
  if (!Number.isFinite(value)) throw new ToolError('计算结果不是有限数值（可能除以了零）');
  return value;
}

class Parser {
  private readonly source: string;
  private position = 0;

  constructor(source: string) {
    this.source = source;
  }

  parseExpression(): number {
    let value = this.parseTerm();
    for (;;) {
      if (this.consume('+')) value += this.parseTerm();
      else if (this.consume('-')) value -= this.parseTerm();
      else return value;
    }
  }

  private parseTerm(): number {
    let value = this.parseFactor();
    for (;;) {
      if (this.consume('*')) value *= this.parseFactor();
      else if (this.consume('/')) value /= this.parseFactor();
      else return value;
    }
  }

  private parseFactor(): number {
    if (this.consume('+')) return this.parseFactor();
    if (this.consume('-')) return -this.parseFactor();
    if (this.consume('(')) {
      const value = this.parseExpression();
      if (!this.consume(')')) this.fail('缺少右括号');
      return value;
    }
    return this.parseNumber();
  }

  private parseNumber(): number {
    this.skipSpaces();
    const match = /^(\d+(\.\d*)?|\.\d+)/.exec(this.source.slice(this.position));
    if (match === null) this.fail('这里应该是数字');
    this.position += match[0].length;
    return Number(match[0]);
  }

  expectEnd(): void {
    this.skipSpaces();
    if (this.position < this.source.length) this.fail('多余的字符');
  }

  private consume(symbol: string): boolean {
    this.skipSpaces();
    if (this.source[this.position] !== symbol) return false;
    this.position += 1;
    return true;
  }

  private skipSpaces(): void {
    while (this.source[this.position] === ' ') this.position += 1;
  }

  private fail(reason: string): never {
    throw new ToolError(`表达式不合法：${reason}（第 ${this.position + 1} 个字符）`);
  }
}
// endregion 四则运算解析器
