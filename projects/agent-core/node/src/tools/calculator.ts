import { evaluate } from './arithmetic.ts';
import { characterCount } from '../text.ts';
import { unknownFields, type Tool } from './types.ts';

const EXPRESSION_PATTERN = /^[0-9+\-*/(). ]+$/;

export const calculator: Tool = {
  name: 'calculator',
  description: '计算只含数字、小数点、+ - * /、括号的四则运算表达式',
  parameters: {
    description: '四则运算，自动执行',
    type: 'object',
    required: ['expression'],
    properties: {
      expression: {
        description: '只含数字、小数点、+ - * /、括号和空格',
        type: 'string',
        minLength: 1,
        maxLength: 200,
        pattern: EXPRESSION_PATTERN.source,
      },
    },
    additionalProperties: false,
  },
  needsApproval: false,

  validate(args) {
    const invalid = unknownFields(args, ['expression']);
    const { expression } = args;
    if (
      typeof expression !== 'string' ||
      characterCount(expression) < 1 ||
      characterCount(expression) > 200 ||
      !EXPRESSION_PATTERN.test(expression)
    ) {
      invalid.push('expression');
    }
    return invalid;
  },

  // 同步计算，直接返回结果；表达式不合法时 evaluate 抛出 ToolError
  execute(args) {
    return { result: { value: evaluate(String(args.expression)) } };
  },
};
