// 演示用的任务。事件存在 sessionStorage 里充当服务端的数据库，刷新页面不会丢。
// 这个文件是现成的，练习里不用改。
import type { Fields } from './contracts.ts';
import { serverClock } from './clock.ts';
import type { AgentEvent } from './events.ts';
import { createServer } from './server.ts';

const STORE = 'demo-server-events';

/** 同一个浏览器里先后登录的两位审核人 */
export const accounts = [
  { id: 'reviewer_lin', name: '林岚' },
  { id: 'reviewer_zhou', name: '周恺' },
] as const;

export const evidence = {
  section: '住宿标准（TRAVEL-07）',
  version: 2,
  quote: '住宿每晚最高报销 650 元。',
};

/** 一个停在等待确认的任务 */
export function waitingRun(
  runId: string,
  tool: { callId: string; name: string; arguments: Fields; expiresInMs?: number },
  startMs: number,
): AgentEvent[] {
  const call = { call_id: tool.callId, name: tool.name, arguments: tool.arguments };
  const expiry = tool.expiresInMs && {
    expires_at: new Date(startMs + tool.expiresInMs).toISOString(),
  };
  const at = new Date(startMs).toISOString();
  return [
    { seq: 1, run_id: runId, at, type: 'run.started', data: {} },
    { seq: 2, run_id: runId, at, type: 'tool.requested', data: call },
    { seq: 3, run_id: runId, at, type: 'tool.approval_required', data: { ...call, ...expiry } },
  ];
}

function seed(startMs: number): AgentEvent[] {
  const save = { callId: 'call_save_note', name: 'save_note' };
  return [
    ...waitingRun(
      'run_travel',
      { ...save, arguments: { title: '差旅住宿标准', content: '住宿每晚最高报销 500 元。' } },
      startMs,
    ),
    ...waitingRun(
      'run_reimburse',
      {
        ...save,
        arguments: { title: '住宿报销复核', content: '复核住宿上限后补充说明。' },
        expiresInMs: 120_000,
      },
      startMs,
    ),
    ...waitingRun(
      'run_cleanup',
      {
        callId: 'call_delete_note',
        name: 'delete_note',
        arguments: { note_id: 'note_2024_travel', title: '2024 版差旅标准' },
      },
      startMs,
    ),
    ...waitingRun(
      'run_share',
      {
        callId: 'call_share_note',
        name: 'save_note',
        arguments: { title: '出差补贴说明', content: '每天补贴 100 元。', visibility: 'public' },
      },
      startMs,
    ),
    ...waitingRun(
      'run_mail',
      {
        callId: 'call_send_email',
        name: 'send_email',
        arguments: { to: ['all@example.com'], subject: '差旅标准更新', body: '详见附件。' },
      },
      startMs,
    ),
  ];
}

const delays = { request: 600, execute: 900 };

export function createDemo() {
  const saved = sessionStorage.getItem(STORE);
  return {
    clock: serverClock(Date.now()),
    server: createServer({
      events: saved ? (JSON.parse(saved) as AgentEvent[]) : seed(Date.now()),
      now: () => Date.now(),
      wait: (what) => new Promise((done) => setTimeout(done, delays[what])),
      wakeAt: (atMs, run) => {
        const timer = setTimeout(run, Math.max(0, atMs - Date.now()));
        return () => clearTimeout(timer);
      },
      onChange: (events) => sessionStorage.setItem(STORE, JSON.stringify(events)),
    }),
  };
}

export function restartDemo() {
  sessionStorage.removeItem(STORE);
  localStorage.clear();
  location.reload();
}
