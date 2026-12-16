import { existsSync } from 'node:fs';
import { test } from 'vitest';
import {
  assertNoLearnerErrors,
  checkTypes,
  lineOf,
  type AssertionResult,
} from '@mll/lesson-kit/types';
import { check, targetFile } from './support.ts';

const REQUIREMENT = '错误码只能用登记过的，状态码要和错误码对上，写错或漏写都编译报错';

function code(lines: string[]): string {
  return ["import { AppError } from 'learner';", ...lines].join('\n');
}

const cases = [
  {
    expect: 'compiles' as const,
    what: '正确的写法',
    code: code([
      "const missing = new AppError('not_found', '会话不存在', 404);",
      'const status: 404 = missing.status;',
      "const invalid = new AppError('invalid_request', '请求不合法', 400, { fields: ['title'] });",
      "new AppError('session_busy', '正在生成回复', 409);",
      'void status; void invalid;',
    ]),
  },
  {
    expect: 'error' as const,
    what: '写错错误码',
    code: code(["new AppError('not_fund', '会话不存在', 404);"]),
  },
  {
    expect: 'error' as const,
    what: '状态码和错误码对不上',
    code: code(["new AppError('not_found', '会话不存在', 500);"]),
  },
  {
    expect: 'error' as const,
    what: '漏写状态码',
    code: code(["new AppError('session_busy', '正在生成回复');"]),
  },
];

test(REQUIREMENT, () => {
  const file = targetFile('errors.ts');
  check(
    existsSync(file),
    '还没有 src/errors.ts，第 1 步要建它',
    '有 src/errors.ts',
    '找不到这个文件',
  );
  const report = checkTypes({
    learnerFile: file,
    assertions: cases.map((item) =>
      item.expect === 'compiles'
        ? { requirement: item.what, expect: 'compiles', code: item.code }
        : {
            requirement: item.what,
            expect: 'error',
            code: item.code,
            line: lineOf(item.code, 'new AppError'),
          },
    ),
  });
  assertNoLearnerErrors(report);
  const failed = report.results.filter((result: AssertionResult) => !result.passed);
  const first = failed[0];
  check(
    first === undefined,
    `src/errors.ts 的类型没有把错误码和状态码绑在一起：${failed.map((r) => r.requirement).join('、')}。${first?.message ?? ''}`,
    first?.requirement === '正确的写法'
      ? "new AppError('not_found', '…', 404) 能编译，status 的类型是 404"
      : `${first?.requirement ?? ''}时编译报错`,
    first?.actual ?? '',
  );
});
