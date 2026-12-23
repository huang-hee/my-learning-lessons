import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  expectContiguous,
  expectSingleTerminalAtEnd,
  firstOf,
  ofType,
  readEvents,
  readUntilClosed,
  typesOf,
} from '../src/harness/events.ts';
import {
  runToEnd,
  runUntil,
  scenario,
  startForThisTest,
  useTarget,
} from '../src/harness/fixtures.ts';
import { createTempDir, restartTestTimeout } from '../src/harness/target.ts';
import { expectStatus } from '../src/harness/status.ts';

const fixture = useTarget();

/** 发起 save_note 任务并等到它请求确认，返回 call_id 和仍然打开的事件流。 */
async function waitForApproval() {
  const api = fixture().api;
  const { run, stream, events } = await runUntil(
    api,
    scenario('tool-approval'),
    'tool.approval_required',
  );
  const required = events.at(-1)!;
  return { api, run, stream, events, callId: required.data.call_id!, required };
}

describe('第 5 步 工具：人工确认', () => {
  it('需要确认的工具：先发 tool.requested，再发 tool.approval_required，任务进入 waiting_approval', async () => {
    const { api, run, stream, events, required } = await waitForApproval();
    stream.close();
    expect(typesOf(events.filter((event) => event.type.startsWith('tool.')))).toEqual([
      'tool.requested',
      'tool.approval_required',
    ]);
    expect(required.data).toMatchObject({
      name: 'save_note',
      arguments: { title: '购物清单', content: '牛奶、鸡蛋、面包' },
    });
    expect(
      (await api.getRun(run.id)).status,
      '收到 tool.approval_required 时任务状态应已是 waiting_approval：状态变化和事件要在同一次持久化里完成',
    ).toBe('waiting_approval');
  });

  it('approve 后：tool.approval_resolved 带最终参数，执行工具，任务完成并回复「已保存」', async () => {
    const { api, run, stream, events, callId, required } = await waitForApproval();
    const afterApprove = await api.approve(run.id, callId);
    expect(['running', 'completed']).toContain(afterApprove.status);
    const all = [...events, ...(await readUntilClosed(stream))];
    expectContiguous(all);
    expectSingleTerminalAtEnd(all);
    expect(ofType(all, 'tool.approval_resolved')[0]?.data).toEqual({
      call_id: callId,
      decision: 'approve',
      arguments: required.data.arguments,
    });
    expect(ofType(all, 'tool.completed')[0]?.data.result).toMatchObject({
      note_id: expect.stringMatching(/^note_/) as unknown,
    });
    expect(await api.getRun(run.id)).toMatchObject({ status: 'completed', output: '已保存' });
  });

  it('approve 时带修改后的参数：按新参数执行，tool.approval_resolved 带新参数', async () => {
    const { api, run, stream, callId } = await waitForApproval();
    const replacement = { title: '改过的标题', content: '改过的内容' };
    await api.approve(run.id, callId, replacement);
    const rest = await readUntilClosed(stream);
    expect(ofType(rest, 'tool.approval_resolved')[0]?.data.arguments).toEqual(replacement);
    expect(ofType(rest, 'tool.completed')).toHaveLength(1);
  });

  it('reject 后：tool.approval_resolved（reject）和 tool.failed（tool_rejected），任务继续并回复「已取消保存」', async () => {
    const { api, run, stream, callId, required } = await waitForApproval();
    await api.reject(run.id, callId);
    const rest = await readUntilClosed(stream);
    expect(typesOf(rest.filter((event) => event.type.startsWith('tool.')))).toEqual([
      'tool.approval_resolved',
      'tool.failed',
    ]);
    expect(rest[0]?.data).toEqual({
      call_id: callId,
      decision: 'reject',
      arguments: required.data.arguments,
    });
    expect(ofType(rest, 'tool.failed')[0]?.data.error?.code).toBe('tool_rejected');
    expect(await api.getRun(run.id)).toMatchObject({ status: 'completed', output: '已取消保存' });
  });

  it('重复提交相同的决定返回 200，不产生新事件', async () => {
    const { api, run, stream, callId } = await waitForApproval();
    await api.approve(run.id, callId);
    await readUntilClosed(stream);
    const ended = await api.getRun(run.id);
    const again = await api.decide(run.id, callId, { decision: 'approve' });
    expectStatus(again, 200);
    expect((await api.getRun(run.id)).last_seq).toBe(ended.last_seq);
  });

  it('对已有决定的调用提交不同的决定返回 409 approval_conflict', async () => {
    const { api, run, stream, callId } = await waitForApproval();
    await api.reject(run.id, callId);
    stream.close();
    await api.expectError(
      409,
      'approval_conflict',
      'POST',
      `/v1/runs/${run.id}/approvals/${callId}`,
      {
        body: { decision: 'approve' },
      },
    );
  });

  it('approve 带的参数不符合工具的参数 Schema 返回 422 invalid_tool_arguments，调用仍在等待确认', async () => {
    const { api, run, stream, callId } = await waitForApproval();
    try {
      const body = await api.expectError(
        422,
        'invalid_tool_arguments',
        'POST',
        `/v1/runs/${run.id}/approvals/${callId}`,
        {
          body: { decision: 'approve', arguments: { title: '', content: '内容' } },
        },
      );
      expect(body.error.details?.fields).toContain('title');
      expect((await api.getRun(run.id)).status).toBe('waiting_approval');
      await api.approve(run.id, callId);
      expect((await api.waitForEnd(run.id)).status).toBe('completed');
    } finally {
      stream.close();
    }
  });

  it.each([
    ['decision 不合法', { decision: 'maybe' }],
    ['缺少 decision', {}],
    ['reject 时带 arguments', { decision: 'reject', arguments: { title: 'a', content: 'b' } }],
    ['arguments 不是对象', { decision: 'approve', arguments: 'x' }],
  ])('请求体不合法（%s）返回 400 invalid_request，调用仍在等待确认', async (_, body) => {
    const { api, run, stream, callId } = await waitForApproval();
    stream.close();
    await api.expectError(
      400,
      'invalid_request',
      'POST',
      `/v1/runs/${run.id}/approvals/${callId}`,
      { body },
    );
    expect((await api.getRun(run.id)).status).toBe('waiting_approval');
  });

  it('批准的参数里有落单的代理项转义返回 400 invalid_request，调用仍在等待确认', async () => {
    const { api, run, stream, callId } = await waitForApproval();
    stream.close();
    await api.expectError(
      400,
      'invalid_request',
      'POST',
      `/v1/runs/${run.id}/approvals/${callId}`,
      {
        rawBody: '{"decision":"approve","arguments":{"title":"\\ud83d","content":"内容"}}',
        headers: { 'Content-Type': 'application/json' },
      },
    );
    expect((await api.getRun(run.id)).status).toBe('waiting_approval');
  });

  it('任务存在但 call_id 不存在时返回 404 not_found，即使请求体不是合法 JSON 也先判断存在性', async () => {
    const { api, run, stream } = await waitForApproval();
    stream.close();
    await api.expectError(404, 'not_found', 'POST', `/v1/runs/${run.id}/approvals/call_missing`, {
      rawBody: '{bad',
      headers: { 'Content-Type': 'application/json' },
    });
    await api.expectError(404, 'not_found', 'POST', '/v1/runs/run_missing/approvals/call_missing', {
      rawBody: '{bad',
      headers: { 'Content-Type': 'application/json' },
    });
  });

  it('已有 3 个任务在等待确认时，其他会话发起的第 4 个任务仍能正常执行完成（规格要求至少 4 个任务能同时处于执行中）', async () => {
    const api = fixture().api;
    for (let index = 0; index < 3; index += 1) {
      const run = await api.createRun(scenario('tool-approval', `并发 ${index}`));
      await api.waitForRun(run.id, (current) => current.status === 'waiting_approval');
    }
    const { run } = await runToEnd(api, scenario('default'));
    expect(run.status, '等待确认的任务不应挡住其他会话的任务').toBe('completed');
  });

  it('会话里有任务在等待确认时，再发起任务返回 409 session_busy', async () => {
    const { api, run, stream } = await waitForApproval();
    stream.close();
    await api.expectError(409, 'session_busy', 'POST', '/v1/runs', {
      body: { input: '再来一个', session_id: run.session_id },
    });
  });

  it('不存在的 call_id 或任务返回 404 not_found', async () => {
    const { api, run, stream } = await waitForApproval();
    stream.close();
    await api.expectError(404, 'not_found', 'POST', `/v1/runs/${run.id}/approvals/call_missing`, {
      body: { decision: 'approve' },
    });
    await api.expectError(404, 'not_found', 'POST', '/v1/runs/run_missing/approvals/call_missing', {
      body: { decision: 'approve' },
    });
  });

  it('对不需要确认、已经执行完的调用提交决定返回 409 run_not_waiting_approval', async () => {
    const api = fixture().api;
    const { run, events } = await runToEnd(api, scenario('tool-auto'));
    const callId = firstOf(events, 'tool.requested').data.call_id!;
    await api.expectError(
      409,
      'run_not_waiting_approval',
      'POST',
      `/v1/runs/${run.id}/approvals/${callId}`,
      {
        body: { decision: 'approve' },
      },
    );
  });

  it('一次返回多个调用时，还没轮到的调用不能提前确认（409 run_not_waiting_approval）', async () => {
    const api = fixture().api;
    const run = await api.createRun(scenario('parallel-tools'));
    const stream = await api.openEvents(run.id);
    try {
      const events = await readEvents(stream, {
        until: (event) => event.type === 'tool.approval_required',
      });
      const calculatorCall = firstOf(events, 'tool.requested').data.call_id!;
      await api.expectError(
        409,
        'run_not_waiting_approval',
        'POST',
        `/v1/runs/${run.id}/approvals/${calculatorCall}`,
        {
          body: { decision: 'approve' },
        },
      );
    } finally {
      stream.close();
    }
  });
});

describe('第 5 步 工具：等待确认时重启', () => {
  it(
    '等待确认的任务在服务重启后变为 failed（server_restarted）',
    async ({ onTestFinished }) => {
      const dbPath = join(createTempDir(), 'agent-core.db');
      const first = await startForThisTest(onTestFinished, { dbPath });
      const run = await first.api.createRun(scenario('tool-approval'));
      await first.api.waitForRun(run.id, (current) => current.status === 'waiting_approval');
      await first.target.stop();

      const second = await startForThisTest(onTestFinished, { dbPath });
      expect(await second.api.getRun(run.id)).toMatchObject({
        status: 'failed',
        error: { code: 'server_restarted' },
      });
      const events = await readUntilClosed(await second.api.openEvents(run.id));
      expectSingleTerminalAtEnd(events);
    },
    restartTestTimeout(),
  );
});
