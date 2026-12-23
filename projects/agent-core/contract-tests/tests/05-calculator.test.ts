import { describe, expect, it } from 'vitest';
import { ofType } from '../src/harness/events.ts';
import { callTool, runToEnd, useTarget } from '../src/harness/fixtures.ts';

const fixture = useTarget();

/** 让模型用这个表达式调用 calculator，返回工具事件和会话里的工具消息。 */
async function calculate(expression: string) {
  const api = fixture().api;
  const { run, events } = await runToEnd(api, callTool('calculator', { expression }));
  expect(run.status, '计算失败不影响任务继续').toBe('completed');
  const messages = await api.messages(run.session_id);
  return {
    run,
    completed: ofType(events, 'tool.completed')[0]?.data.result?.value,
    failed: ofType(events, 'tool.failed')[0]?.data.error?.code,
    toolContent: messages.find((message) => message.role === 'tool')?.content ?? '',
  };
}

interface Outcome {
  completed: unknown;
  failed: string | undefined;
}

function describeOutcome({ completed, failed }: Outcome): string {
  if (failed !== undefined) return `tool.failed 事件，错误码是 ${failed}`;
  if (completed === undefined) return '没有 tool.completed，也没有 tool.failed 事件';
  return `tool.completed 事件，结果是 ${JSON.stringify(completed)}`;
}

function expectFailure(expression: string, outcome: Outcome, code: string): void {
  if (outcome.completed === undefined && outcome.failed === code) return;
  const shown = JSON.stringify(
    expression.length > 40 ? `${expression.slice(0, 40)}……` : expression,
  );
  expect.fail(
    `计算 ${shown} 应该报错${outcome.completed === undefined ? '，错误码不对' : `，实际得到 ${JSON.stringify(outcome.completed)}`}\n` +
      `期望：tool.failed 事件，错误码是 ${code}\n实际：${describeOutcome(outcome)}`,
  );
}

describe('第 5 步 工具：计算器', () => {
  it.each([
    // 空格
    ['1 + 2', 3],
    [' 1+2 ', 3],
    ['( 1 + 2 ) * 3', 9],
    // 优先级和左结合
    ['2+3*4', 14],
    ['10-3-2', 5],
    ['8/4/2', 1],
    ['2*(3+4)-6/3', 12],
    // 小数和一元符号
    ['0.1+0.2', 0.3],
    ['.5', 0.5],
    ['7/2', 3.5],
    ['-3+5', 2],
    ['2*-3', -6],
    ['-(1+2)', -3],
    // 边界
    ['12345678*1000', 12345678000],
    ['99 层括号', 1, `${'('.repeat(99)}1${')'.repeat(99)}`],
    ['100 个 1 相加（200 个字符）', 100, `1${'+1'.repeat(99)} `],
  ])('计算 %j 得到 %d', async (name, expected, expression = name) => {
    const { completed, failed, toolContent } = await calculate(expression);
    if (typeof completed !== 'number' || Math.abs(completed - expected) > 1e-9) {
      expect.fail(
        `${name.trim()} 应得 ${expected}，实际${completed === undefined ? '没有算出来' : `得 ${JSON.stringify(completed)}`}\n` +
          `期望：tool.completed 事件里的 value 是 ${expected}\n实际：${describeOutcome({ completed, failed })}`,
      );
    }
    expect(JSON.parse(toolContent), '会话里的工具消息应和 tool.completed 事件里的结果一样').toEqual(
      { value: completed },
    );
  });

  it.each(['1 2', '(1', '1)', '()', '1..2', '2**3', '1+', '*1', '1/0', '1/(1-1)', '0/0', ' '])(
    '%j 无法得到有限数值：tool.failed（tool_error）',
    async (expression) => {
      const { completed, failed, toolContent } = await calculate(expression);
      expectFailure(expression, { completed, failed }, 'tool_error');
      expect(
        JSON.parse(toolContent),
        '会话里的工具消息应带上错误码，模型才知道没有算出来',
      ).toMatchObject({ error: { code: 'tool_error' } });
    },
  );

  it.each([
    ['201 个字符', `1${'+1'.repeat(100)}`],
    ['空字符串', ''],
    ['含字母', '1+a'],
    ['含换行', '1+\n2'],
  ])('表达式不符合参数 Schema（%s）：tool.failed（invalid_tool_arguments）', async (_, text) => {
    expectFailure(text, await calculate(text), 'invalid_tool_arguments');
  });

  it.each([
    ['1+2', '3'],
    ['0*-1', '0'],
  ])('%s 的结果写成整数 %s：事件和工具消息里都不带小数部分', async (expression, expected) => {
    const { run, toolContent } = await calculate(expression);
    // 3 和 3.0 用 JSON.parse 解析后一样，所以要看原文
    const written = new RegExp(`"value"\\s*:\\s*${expected}\\s*\\}`);
    expect(toolContent).toMatch(written);
    const { api } = fixture();
    const stream = await api.fetch(`/v1/runs/${run.id}/events`, {
      headers: { Authorization: `Bearer ${api.key}` },
    });
    const lines = (await stream.text()).split(/\r\n|\r|\n/);
    const line = lines.find((text) => text.includes('"tool.completed"') && text.startsWith('data'));
    expect(line).toMatch(written);
  });
});
