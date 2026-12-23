import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { printJudgeOutcome } from '../src/judge.ts';
import { captureOutput } from './helpers.ts';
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

describe('测试跑到一半被中断', () => {
  it('没有跑到的要求不算满足，也不显示没有名字的用例', () => {
    const results = parseJUnitXml(`<testsuites><testsuite>
      <testcase classname="tests.test_a" name="test_a"/>
      <testcase time="0.001"/>
      <testcase classname="tests.test_a" name="test_b">
        <properties><property name="requirement" value="第二条要求"/></properties>
        <skipped type="pytest.skip" message="没有跑到：测试进程被中断了">a.py:3: 没有跑到</skipped>
      </testcase>
    </testsuite></testsuites>`);
    expect(results).toEqual([
      { name: 'test_a', passed: true },
      {
        name: '正在判的这一条，以及排在它后面的要求',
        passed: false,
        skipped: true,
        message: '判题跑到一半被中断了，后面的要求都没有结论',
      },
      { name: '第二条要求', passed: false, skipped: true, message: '测试进程被中断了' },
    ]);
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

  it('准备阶段出错的包装去掉后，实际值末尾不多出引号', () => {
    const failure = describeFailure(
      'failed on setup with "连不上\n期望：能连上\n实际：被拒绝"',
      '',
    );
    expect(failure).toEqual({ message: '连不上', expected: '能连上', actual: '被拒绝' });
  });

  it('期望、实际有好几行时完整显示，去掉测试工具附加的行', () => {
    const message = [
      'AssertionError: 日志不对',
      '期望：两行 JSON',
      '  {"a": 1}',
      '实际：',
      '{',
      '  "a": 1',
      '',
      '}',
      'assert False',
      ' +  where False = f()',
    ].join('\n');
    expect(describeFailure(message, '')).toEqual({
      message: '日志不对',
      expected: '两行 JSON\n  {"a": 1}',
      actual: '{\n  "a": 1\n\n}',
    });
    const vitest = describeFailure('说明\n期望：1\n实际：2: expected 2 to be 1\n多出来的', '');
    expect(vitest.actual).toBe('2: expected 2 to be 1');
  });

  it('几万行的差异默认只显示第一处不同附近的几十行，加 --verbose 才全部显示', () => {
    const event = (seq: number, mark: string) => [
      `${mark} {`,
      `${mark}   "seq": ${seq},`,
      `${mark} },`,
    ];
    const same = Array.from({ length: 3000 }, (_, seq) => event(seq, ' ')).flat();
    const added = Array.from({ length: 10_000 }, (_, seq) => event(seq, '+')).flat();
    const body = [
      'AssertionError: expected [ { …(1) } ] to deeply equal [ { …(1) } ]',
      '',
      '- Expected',
      '+ Received',
      '',
      ...same,
      '-   "last": true,',
      ...added,
    ].join('\n');
    const failure = describeFailure(body.split('\n')[0]!, body);
    expect(failure.expected).toContain('……（前面 8995 行两边相同，全文共 9001 行）');
    expect(failure.expected).toContain('"last": true,');
    expect(failure.actual).toContain('加 --verbose 看完整内容');

    const print = (verbose: boolean) => {
      const out = captureOutput();
      const results = [{ name: '续传', passed: false, ...failure }];
      const outcome = { kind: 'completed', results, commandExitCode: 1, output: '' } as const;
      printJudgeOutcome(outcome, out, { verbose, retryCommand: 'pnpm lesson test 1.7' });
      return out.text().split('\n').length;
    };
    expect(print(false)).toBeLessThan(120);
    expect(print(true)).toBeGreaterThan(30_000);
  });

  it('实际值太长时截断，写明省略了多少', () => {
    const lines = Array.from({ length: 50 }, (_, index) => `第 ${index} 行`);
    const { actual } = describeFailure(`说明\n期望：短\n实际：${lines.join('\n')}`, '');
    expect(actual?.split('\n').slice(-2)).toEqual([
      '第 39 行',
      '……（后面还有 10 行、69 个字符，加 --verbose 看完整内容）',
    ]);
    const long = describeFailure(`说明\n期望：短\n实际：${'x'.repeat(5000)}`, '').actual;
    expect(long).toMatch(/^x{4000}\n……（后面还有 1000 个字符，/);
  });

  it.each([
    'TimeoutError: The operation was aborted due to timeout',
    'HeadersTimeoutError: Headers Timeout Error',
    'Error: Timed out in waitFor!',
  ])('等学习者的代码等到了超时，说成没有等到：%s', (message) => {
    const [result] = parseJUnitXml(
      `<testsuite><testcase name="甲"><failure message="${message}" type="Error">x</failure></testcase></testsuite>`,
    );
    expect(result?.message).toMatch(/^判题等到超时也没有等到你的代码给出结果/);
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

describe('没有跑到的用例', () => {
  it('Vitest 的测试进程突然退出时，那个文件里写成通过的用例不算通过', () => {
    const results = parseJUnitXml(`<testsuites>
      <testsuite name="a.test.ts"><testcase classname="a.test.ts" name="一"/></testsuite>
      <testsuite name="b.test.ts"><testcase classname="b.test.ts" name="二"/></testsuite>
      <testsuite name="vitest unhandled errors">
        <testcase classname="vitest unhandled errors" name="Unhandled Error: [vitest-pool]: Worker forks emitted error.">
          <error message="[vitest-pool]: Worker forks emitted error." type="Error">
Error: [vitest-pool]: Worker forks emitted error.
Caused by: Error: Worker exited unexpectedly with signal SIGKILL during started state while running test file /tmp/lesson/b.test.ts
          </error>
        </testcase>
      </testsuite>
    </testsuites>`);
    expect(results.slice(0, 2)).toEqual([
      { name: '一', passed: true },
      { name: '二', passed: false, skipped: true },
    ]);
    expect(results[2]).toMatchObject({
      loadFailed: true,
      message: expect.stringContaining('突然退出') as string,
      actual: expect.stringContaining('b.test.ts：退出码或信号是 SIGKILL') as string,
    });
  });

  it('describe 的 beforeAll 失败时，原因单独说明，不算一条要求', () => {
    const results = parseJUnitXml(`<testsuite name="a.test.ts">
      <testcase classname="a.test.ts" name="甲 &gt; 一"><skipped/></testcase>
      <testcase classname="a.test.ts" name="乙 &gt; 二"/>
      <testcase classname="a.test.ts" name="甲"><failure message="数据库没有启动" type="Error"/></testcase>
    </testsuite>`);
    expect(results).toMatchObject([
      { name: '甲 > 一', skipped: true },
      { name: '乙 > 二', passed: true },
      { name: '判题测试没能运行（甲）', loadFailed: true, message: '数据库没有启动' },
    ]);
  });
});
