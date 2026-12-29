import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as verify, vi } from 'vitest';
import type {
  AgentEvent,
  AskResult,
  Citation,
  Knowledge,
  LogEntry,
} from '../solution/src/contracts';
import type * as AppModule from '../solution/src/App';
import type * as KnowledgeModule from '../solution/src/knowledge';
import type * as ProjectionModule from '../solution/src/projection';
import type * as EngineModule from '../solution/src/run-engine';
import type * as StoreModule from '../solution/src/run-store';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const load = (file: string): Promise<unknown> => import(join(target, 'src', file));
/** 重新执行一遍被测代码，再取 App。刷新页面以后，模块里的变量也会清空 */
export async function loadApp() {
  vi.resetModules();
  return ((await load('App.tsx')) as typeof AppModule).App;
}
export const { createHttpKnowledge, KnowledgeError, verifiedExcerpt } = (await load(
  'knowledge.ts',
)) as typeof KnowledgeModule;
export const { project } = (await load('projection.ts')) as typeof ProjectionModule;
export const { RunEngine, emptySource } = (await load('run-engine.ts')) as typeof EngineModule;
export const { loadRuns, saveRuns, MAX_RUNS } = (await load('run-store.ts')) as typeof StoreModule;
export type { RunEngine as Engine } from '../solution/src/run-engine';
export type { KnowledgeError as RequestError } from '../solution/src/knowledge';

export const lodging = {
  id: 'lodging',
  title: '差旅制度核对',
  question: '过夜能报多少？',
  kbId: 'travel',
};
export const train = {
  id: 'train',
  title: '高铁席别核对',
  question: '高铁报多少？',
  kbId: 'train',
};
export const document = {
  doc_id: 'expense-policy',
  title: '差旅制度',
  version: 2,
  markdown: '🧳\n每晚 650 元\n',
};
export const citation: Citation = {
  kbId: 'travel',
  doc_id: document.doc_id,
  title: document.title,
  version: 2,
  start: 2,
  end: 10,
  quote: '每晚 650 元',
};
export const answer = {
  status: 'answered' as const,
  answer: '住宿标准为 650 元。',
  citations: [citation],
} satisfies AskResult;

export function knowledge(overrides: Partial<Knowledge> = {}): Knowledge {
  return {
    ask: () => Promise.resolve(answer),
    document: () => Promise.resolve(document),
    ...overrides,
  };
}

export function inspect(engine: EngineModule.RunEngine, sessionId = lodging.id) {
  const run = engine.getRun(sessionId);
  if (!run) {
    throw new Error(
      '发生了什么：读取会话的任务。\n期望：启动后会话内存在任务。\n实际：没有任务，请检查 start。',
    );
  }
  return { run, view: project(run.id, run.entries) };
}

export function check(actual: unknown, expected: unknown, action: string) {
  expect(
    actual,
    `发生了什么：${action}。\n期望：${JSON.stringify(expected)}。\n实际：${JSON.stringify(actual)}。`,
  ).toEqual(expected);
}

/** 期望不抛错的操作。抛了就拿错误当结果，说明里能看到是哪一步 */
export function attempt<T>(work: () => T): T | string {
  try {
    return work();
  } catch (error) {
    return `抛出 ${String(error)}`;
  }
}

/** 相当于浏览器完全禁止存储：连取 localStorage 都会抛错。用 vi.restoreAllMocks 恢复 */
export function forbidStorage() {
  for (const area of ['localStorage', 'sessionStorage'] as const) {
    vi.spyOn(window, area, 'get').mockImplementation(() => {
      throw new DOMException('不允许使用存储', 'SecurityError');
    });
  }
}

// 用例会换成假时钟，计时用真的
const { setTimeout: startTimer, clearTimeout: stopTimer } = globalThis;
/** seconds 是这条用例的时限。到时间由这里报出是哪一条卡住，测试工具自己的时限再晚一秒 */
export function test(name: string, work: () => void | Promise<void>, seconds = 5) {
  verify(name, { timeout: (seconds + 1) * 1000 }, async () => {
    let timer: ReturnType<typeof startTimer> | undefined;
    const stuck = new Promise<never>((_, reject) => {
      timer = startTimer(() => {
        reject(
          new Error(
            `发生了什么：执行「${name}」。\n期望：${seconds} 秒内走完。\n实际：等了 ${seconds} 秒还没结束，代码可能在等一个不会来的结果。`,
          ),
        );
      }, seconds * 1000);
    });
    try {
      await Promise.race([work(), stuck]);
    } catch (error) {
      if (error instanceof Error && error.message.includes('发生了什么：')) throw error;
      throw new Error(
        `发生了什么：执行「${name}」。\n期望：操作能到达用例检查的业务结果。\n实际：${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    } finally {
      stopTimer(timer);
    }
  });
}

export function entry(
  seq: number,
  content: Pick<AgentEvent, 'type' | 'data'>,
  run_id = 'run_a',
): LogEntry {
  return { event: { run_id, seq, at: '2026-01-01T00:00:00Z', ...content } as AgentEvent };
}

export const started = entry(1, { type: 'run.started', data: {} });
export const answered: LogEntry = {
  ...entry(2, {
    type: 'message.completed',
    data: { message_id: 'msg_a', content: answer.answer },
  }),
  evidence: [citation],
};
export const requested = entry(3, {
  type: 'tool.requested',
  data: { call_id: 'call_a', name: 'save_note', arguments: { title: '草案', content: '原报告' } },
});
export const waiting = entry(4, { type: 'tool.approval_required', data: requested.event.data });
