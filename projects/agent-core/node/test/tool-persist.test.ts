import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { now } from '../src/clock.ts';
import { loadConfig } from '../src/config.ts';
import { migrate } from '../src/db/migrations.ts';
import { EventBus } from '../src/events/event-bus.ts';
import { RunEvents } from '../src/events/run-events.ts';
import { ActiveRuns } from '../src/runner/active-runs.ts';
import { processToolCall } from '../src/runner/tool-call.ts';
import { insertRun, getRun } from '../src/store/runs.ts';
import { insertSession } from '../src/store/sessions.ts';
import { saveNote } from '../src/tools/save-note.ts';
import type { Tool } from '../src/tools/types.ts';

const RUN_ID = 'run_0123456789abcdef';

/** 执行一次工具调用；beforeResult 在工具返回之前运行，用来模拟这时任务被取消。 */
async function runTool(beforeResult: (events: RunEvents) => void) {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const events = new RunEvents(db, new EventBus());
  const createdAt = now();
  insertSession(db, { id: 'ses_0123456789abcdef', owner: 'test', createdAt });
  insertRun(db, {
    id: RUN_ID,
    owner: 'test',
    sessionId: 'ses_0123456789abcdef',
    input: '保存',
    agentSnapshot: null,
    idempotencyKey: null,
    requestHash: null,
    createdAt,
  });
  events.markStarted(RUN_ID);
  const tool: Tool = {
    ...saveNote,
    needsApproval: false,
    execute: async (args, context) => {
      const output = await saveNote.execute(args, context);
      beforeResult(events);
      return output;
    },
  };
  const outcome = await processToolCall(
    { config: loadConfig({ API_KEYS: 'test' }), db, events, activeRuns: new ActiveRuns() },
    getRun(db, RUN_ID),
    { id: 'c1', name: 'save_note', arguments: '{"title":"标题","content":"正文"}' },
    new AbortController().signal,
    tool,
  );
  const count = (sql: string) => db.prepare(sql).get()?.count;
  return {
    outcome: outcome.kind,
    notes: count('SELECT COUNT(*) AS count FROM notes'),
    messages: count("SELECT COUNT(*) AS count FROM messages WHERE role = 'tool'"),
    completed: count("SELECT COUNT(*) AS count FROM events WHERE type = 'tool.completed'"),
  };
}

it('工具的写入和 tool.completed、tool 消息一起提交', async () => {
  expect(await runTool(() => undefined)).toEqual({
    outcome: 'continue',
    notes: 1,
    messages: 1,
    completed: 1,
  });
});

it('工具返回之前任务已被取消：笔记、事件、消息都不写', async () => {
  expect(await runTool((events) => events.finish(RUN_ID, { status: 'cancelled' }))).toEqual({
    outcome: 'stop',
    notes: 0,
    messages: 0,
    completed: 0,
  });
});
