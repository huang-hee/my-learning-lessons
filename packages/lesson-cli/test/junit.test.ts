import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeEntities, describeFailure, parseJUnitXml } from '../src/reporters/junit.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('parseJUnitXml', () => {
  it('把 Vitest 报告转成统一结果：用例名、期望值、实际值、堆栈', () => {
    const [first, second, third] = parseJUnitXml(fixture('vitest-report.xml'));
    expect(first).toMatchObject({
      name: '发送后文字分多次追加，不是一次性出现',
      passed: false,
      message: '收到「你好」这一片后，它应该接在已显示的文字后面',
      expected: '你好',
      actual: '',
    });
    expect(first?.stack).toContain('tests/useChatStream.test.tsx:51:61');
    expect(second).toMatchObject({ expected: '1', actual: '2' });
    expect(third).toEqual({ name: '组件卸载时中断请求', passed: true });
  });

  it('把 pytest 报告转成统一结果：用例名取 requirement 属性，解码 &#10; 换行', () => {
    const results = parseJUnitXml(fixture('pytest-report.xml'));
    expect(results.map((result) => result.name)).toEqual([
      '同时进行的请求数不超过上限',
      '请求会并发进行，能用满上限，而不是一个接一个',
      '单个请求超时或失败不影响其他请求',
      'test_plain',
    ]);
    expect(results[0]?.passed).toBe(true);
    expect(results[1]).toMatchObject({
      passed: false,
      message: 'limit=3、6 个请求时，应该有 3 个请求同时进行',
      expected: '同一时刻 3 个',
      actual: '同一时刻最多 1 个',
    });
    expect(results[2]?.message).toContain('运行超过 10 秒还没结束');
    expect(results[3]).toEqual({ name: 'test_plain', passed: false, skipped: true });
  });

  it('测试文件整个没能加载时，用例名说明是判题测试没能运行', () => {
    const xml = `<testsuites><testsuite name="a"><testcase classname="tests/a.test.ts" name="tests/a.test.ts">
      <failure message="Transform failed with 1 error">Error: Transform failed</failure></testcase></testsuite></testsuites>`;
    expect(parseJUnitXml(xml)[0]).toMatchObject({
      name: '判题测试没能运行（tests/a.test.ts）',
      passed: false,
      message: 'Transform failed with 1 error',
    });
  });

  it('error 元素与 failure 一样算不通过', () => {
    const xml = '<testsuite><testcase name="x"><error message="boom"/></testcase></testsuite>';
    expect(parseJUnitXml(xml)).toEqual([{ name: 'x', passed: false, message: 'boom' }]);
  });
});

describe('describeFailure', () => {
  it('多行差异保留内容自己的缩进，只去掉差异块统一的缩进和标记', () => {
    const body = [
      'AssertionError: expected { status: 501 } to deeply equal { status: 404 }',
      '',
      '    - Expected',
      '    + Received',
      '',
      '      {',
      '        "body": {',
      '    -     "code": "not_found",',
      '    +     "code": "internal_error",',
      '        },',
      '      }',
      '',
      '     ❯ tests/a.test.ts:1:1',
    ].join('\n');
    const failure = describeFailure(
      'expected { status: 501 } to deeply equal { status: 404 }',
      body,
    );
    expect(failure.expected).toBe(
      ['{', '  "body": {', '    "code": "not_found",', '  },', '}'].join('\n'),
    );
    expect(failure.actual).toBe(
      ['{', '  "body": {', '    "code": "internal_error",', '  },', '}'].join('\n'),
    );
  });

  it('识别 pytest 断言改写出的 assert 实际 == 期望', () => {
    expect(describeFailure('AssertionError: assert 3 == 2', '')).toEqual({
      message: '',
      actual: '3',
      expected: '2',
    });
  });

  it('认不出期望值时只给说明，原始输出放进堆栈', () => {
    expect(describeFailure('TypeError: x is not a function', 'at foo (a.ts:1:1)')).toEqual({
      message: 'TypeError: x is not a function',
      stack: 'at foo (a.ts:1:1)',
    });
  });

  it('去掉 Vitest 比较对象时附加的英文说明，期望值和实际值照常取出', () => {
    const message =
      'expected { status: 501, …(1) } to match object { status: 404 }\n(1 matching property omitted from actual)';
    const body = [
      `AssertionError: ${message}`,
      '',
      '- Expected',
      '+ Received',
      '',
      '  {',
      '-   "status": 404,',
      '+   "status": 501,',
      '  }',
    ].join('\n');
    const failure = describeFailure(message, body);
    expect(failure.message).toBe('');
    expect(failure.expected).toBe('{\n  "status": 404,\n}');
  });

  it('去掉 pytest 准备阶段出错时的 failed on setup with 包装', () => {
    const message =
      'failed on setup with "  File "/w/fetcher.py", line 70\n    def broken(:\nSyntaxError: invalid syntax"';
    const failure = describeFailure(message, '');
    expect(failure.message).not.toContain('failed on setup');
    expect(failure.message?.endsWith('SyntaxError: invalid syntax')).toBe(true);
  });

  it('去掉终端颜色码', () => {
    expect(describeFailure('\u001b[31m出错了\u001b[39m', '').message).toBe('出错了');
  });
});

describe('CDATA', () => {
  it('CDATA 里的内容按原文保留，不解码实体', () => {
    const xml =
      '<testsuite><testcase name="x"><failure message="m"><![CDATA[a &lt; b]]></failure></testcase></testsuite>';
    expect(parseJUnitXml(xml)[0]?.stack).toBe('a &lt; b');
  });
});

describe('decodeEntities', () => {
  it('一次解码命名实体和数字引用，不会把 &amp;#10; 解成换行', () => {
    expect(decodeEntities('a&#10;b&#x4e2d;&lt;&amp;#10;')).toBe('a\nb中<&#10;');
  });
});
