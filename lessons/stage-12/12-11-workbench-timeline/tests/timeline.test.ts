import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type { RunEvent } from '../solution/src/events.ts';
import type * as TimelineModule from '../solution/src/timeline.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { commandFor, emptyLog, historyQuery, projectTimeline, receive } = (await import(
  join(target, 'src', 'timeline.ts')
)) as typeof TimelineModule;

function check(scene: string, field: string, actual: unknown, expected: unknown): void {
  if (isDeepStrictEqual(actual, expected)) return;
  throw new Error(
    `发生了什么：${scene}\n期望：${field}为 ${JSON.stringify(expected)}\n实际：${field}为 ${JSON.stringify(actual)}`,
  );
}

function grade(name: string, scene: string, verify: () => void): void {
  test(name, () => {
    try {
      verify();
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('发生了什么：')) throw error;
      throw new Error(
        `发生了什么：${scene}\n期望：处理这组输入并返回时间线数据\n实际：调用时抛出了异常，请检查该场景使用的函数`,
        { cause: error },
      );
    }
  });
}

const runId = 'run-A';
const start: RunEvent = { runId, seq: 1, eventType: 'run.started', data: {} };
const delta: RunEvent = {
  runId,
  seq: 2,
  eventType: 'message.delta',
  data: { message_id: 'draft', delta: '上海住宿费用' },
};
const draft: RunEvent = {
  ...delta,
  seq: 3,
  data: { message_id: 'draft', delta: '待核对' },
};
const citation = {
  sourceId: 'policy-1',
  title: '差旅管理办法 4.2',
  excerpt: '上海住宿上限 650 元/晚',
};
const note = { title: '住宿报销差额', content: '上海住宿 680 元，比上限高 30 元' };
const message: RunEvent = {
  runId,
  seq: 4,
  eventType: 'message.completed',
  data: { message_id: 'draft', content: '住宿超出上限 30 元' },
};
const request: RunEvent = {
  runId,
  seq: 2,
  eventType: 'tool.approval_required',
  data: { call_id: 'call-1', name: 'save_note', arguments: note },
};
const approved: RunEvent = {
  runId,
  seq: 3,
  eventType: 'tool.approval_resolved',
  data: { call_id: request.data.call_id, decision: 'approve', arguments: note },
};
const completed: RunEvent = {
  runId,
  seq: 4,
  eventType: 'run.completed',
  data: { output: '已保存住宿核对笔记' },
};
const cancelled: RunEvent = { runId, seq: 3, eventType: 'run.cancelled', data: {} };
const failed: RunEvent = {
  runId,
  seq: 2,
  eventType: 'run.failed',
  data: { error: { code: 'model_timeout', message: '上游超时' } },
};

grade('没有事件时显示排队且游标为零', '打开还没收到任何事件的运行', () => {
  const log = emptyLog(runId);
  const view = projectTimeline(log);
  check(
    '打开新运行',
    '运行、状态、事件和游标',
    [view.runId, view.status, view.events, log.cursor],
    [runId, 'queued', [], 0],
  );
});

grade('流式消息合并成一条且完成后保留引用', '同一消息先收到片段再收到定稿与引用', () => {
  const partial = receive(emptyLog(runId, new Map([['draft', [citation]]])), [start, delta, draft]);
  check('收到两个片段', '消息内容', projectTimeline(partial).messages, [
    { id: 'draft', text: '上海住宿费用待核对', citations: [] },
  ]);
  const finished = receive(partial, [message]);
  check('收到同一消息的定稿', '消息和引用', projectTimeline(finished).messages, [
    { id: 'draft', text: '住宿超出上限 30 元', citations: [citation] },
  ]);
});

grade('审批决定只结束等待且取消移除未处理审批', '收到审批请求后分别收到同意或取消', () => {
  const waiting = receive(emptyLog(runId), [start, request]);
  check(
    '收到审批请求',
    '状态和审批',
    [projectTimeline(waiting).status, projectTimeline(waiting).approval],
    ['waiting_approval', { callId: 'call-1', name: 'save_note', arguments: note }],
  );
  const otherCall: RunEvent = {
    ...approved,
    data: { call_id: 'different', decision: 'approve', arguments: note },
  };
  check(
    '另一调用收到决定',
    '当前审批',
    projectTimeline(receive(waiting, [otherCall])).approval?.callId,
    'call-1',
  );
  const decided = projectTimeline(receive(waiting, [approved]));
  check(
    '同意当前调用，工具结果还没到',
    '状态和审批',
    [decided.status, decided.approval],
    ['running', null],
  );
  const done = projectTimeline(receive(waiting, [approved, completed]));
  check(
    '收到任务终态',
    '状态与输出',
    [done.status, done.output],
    ['completed', '已保存住宿核对笔记'],
  );
  const stopped = projectTimeline(receive(waiting, [cancelled]));
  check('等待时取消运行', '状态和审批', [stopped.status, stopped.approval], ['cancelled', null]);
});

grade('任务结束后迟到的事件不改变结论', '任务已有终态，之后又收到其他事件', () => {
  const finals: [string, RunEvent, unknown[]][] = [
    ['取消', { ...cancelled, seq: 4 }, ['cancelled', null, null]],
    ['完成', completed, ['completed', '已保存住宿核对笔记', null]],
    ['失败', { ...failed, seq: 4 }, ['failed', null, '上游超时']],
  ];
  const late: RunEvent[] = [
    { ...draft, seq: 5 },
    { ...request, seq: 6 },
    { ...start, seq: 7 },
    { ...completed, seq: 8, data: { output: '迟到的结果' } },
    { ...failed, seq: 9, data: { error: { code: 'late', message: '迟到的失败' } } },
    { ...cancelled, seq: 10 },
  ];
  for (const [name, final, expected] of finals) {
    let log = receive(emptyLog(runId), [start, delta, draft, final]);
    for (const event of late) {
      log = receive(log, [event]);
      const view = projectTimeline(log);
      check(
        `${name}之后收到 ${event.eventType}`,
        '状态、输出、错误、审批和消息正文',
        [
          view.status,
          view.output,
          view.error,
          view.approval,
          view.messages.map(({ text }) => text),
        ],
        [...expected, null, ['上海住宿费用待核对']],
      );
    }
  }
});

grade('重复送达的事件只应用一次', '历史和实时各送来同一个流式片段', () => {
  const history = receive(emptyLog(runId), [start, delta]);
  const replay = receive(history, [delta, draft, draft]);
  const view = projectTimeline(replay);
  check(
    '同一片段重复送达',
    '序号列表和消息',
    [view.events.map(({ seq }) => seq), view.messages[0]?.text],
    [[1, 2, 3], '上海住宿费用待核对'],
  );
});

grade('缺号时等待历史补齐再推进连续游标', '先收第 3、4 条，再通过历史补回第 2 条', () => {
  const history = receive(emptyLog(runId), [start]);
  const staged = receive(history, [message, draft]);
  check(
    '先收到 4 和 3',
    '游标和可见序号',
    [staged.cursor, projectTimeline(staged).events.map(({ seq }) => seq)],
    [1, [1]],
  );
  const repaired = receive(staged, [delta, draft]);
  check(
    '历史补来 2，顺便又送来 3',
    '游标和可见序号',
    [repaired.cursor, projectTimeline(repaired).events.map(({ seq }) => seq)],
    [4, [1, 2, 3, 4]],
  );
});

grade('切换运行时拒收其他运行同号的晚到事件', '切到 B 后仍收到 A 的历史响应', () => {
  const otherRun = 'run-B';
  const other = receive(emptyLog(otherRun), [{ ...start, runId: otherRun }, failed]);
  const view = projectTimeline(other);
  check(
    'A 的失败事件晚到',
    'B 的状态、游标和事件所属运行',
    [view.status, other.cursor, view.events.map(({ runId }) => runId)],
    ['running', 1, [otherRun]],
  );
  const original = receive(emptyLog(runId), [start, failed]);
  check(
    '切回 A',
    'A 的失败状态与说明',
    [projectTimeline(original).status, projectTimeline(original).error],
    ['failed', '上游超时'],
  );
});

grade('回放只显示选定前缀且不生成写入命令', '已取消的运行回放到曾等待审批的时刻', () => {
  const log = receive(emptyLog(runId), [start, request, cancelled]);
  const view = projectTimeline(log, 2);
  check(
    '从已取消回看序号 2',
    '状态和序号',
    [view.status, view.events.map(({ seq }) => seq)],
    ['waiting_approval', [1, 2]],
  );
  check(
    '回放期间',
    '审批与取消命令',
    [commandFor(view, 'approve', true), commandFor(view, 'cancel', true)],
    [null, null],
  );
  check('退出回放后', '取消命令', commandFor(projectTimeline(log), 'cancel', false), null);
  const live = projectTimeline(receive(emptyLog(runId), [start, request]));
  check('实时等待审批', '拒绝命令', commandFor(live, 'reject', false), {
    kind: 'decide',
    runId,
    callId: 'call-1',
    decision: 'reject',
  });
  check('实时等待审批', '取消命令', commandFor(live, 'cancel', false), { kind: 'cancel', runId });
});

grade('读取失败后用同一运行的连续游标重试', '运行已收 1 至 2，先收到序号 4，补洞请求失败', () => {
  const log = receive(emptyLog(runId), [start, delta, message]);
  const requestBeforeFailure = historyQuery(log);
  check('第一次补洞', '目标运行和排除式游标', requestBeforeFailure, { runId, after: 2 });
  check(
    '错误未交付事件，重试同一运行',
    '目标运行和排除式游标',
    historyQuery(log),
    requestBeforeFailure,
  );
  const repaired = receive(log, [draft, message]);
  check('重试成功', '下一次读取的游标', historyQuery(repaired), { runId, after: 4 });
});
