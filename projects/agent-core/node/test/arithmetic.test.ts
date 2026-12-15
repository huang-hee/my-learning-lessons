import { describe, expect, it } from 'vitest';
import { evaluate } from '../src/tools/arithmetic.ts';
import { ToolError } from '../src/tools/types.ts';

describe('四则运算解析器', () => {
  it.each([
    ['1+2', 3],
    ['2*3+4', 10],
    ['2*(3+4)', 14],
    ['10/4', 2.5],
    ['-3+5', 2],
    ['-(2+3)*2', -10],
    [' 1 + 2 * 3 ', 7],
    ['.5+1.', 1.5],
    ['8-3-2', 3],
    ['16/4/2', 2],
  ])('%s = %d', (expression, value) => {
    expect(evaluate(expression)).toBe(value);
  });

  it.each(['1+', '(1+2', '1 2', '()', '1+2)', ''])(
    '不合法的表达式「%s」抛出 ToolError',
    (expression) => {
      expect(() => evaluate(expression)).toThrow(ToolError);
    },
  );

  it('除以零得不到有限数值，抛出 ToolError', () => {
    expect(() => evaluate('1/0')).toThrow(ToolError);
  });
});
