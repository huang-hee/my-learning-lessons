// 假的 Agent 服务：现场生成一次长运行的事件，按真实的节奏推给页面。这个文件是现成的，练习里不用改。
import type { AgentEvent } from '../projection/events.ts';
import type { Connect } from '../projection/run-cache.ts';

type Entry = AgentEvent extends infer Event
  ? Event extends AgentEvent
    ? Omit<Event, 'seq' | 'run_id' | 'at'>
    : never
  : never;

export type Message = { id: string; role: 'user' | 'agent'; text: string };

// region sizes
/** 每次运行有多少个工具步骤，会话里有多少条历史消息，一次回答有多少个片段 */
export const STEPS = 3000;
export const MESSAGES = 2000;
export const PIECES = 1200;
/** 模型每秒大约吐出这么多个片段 */
export const PIECES_PER_SECOND = 200;
// endregion sizes

const origin = Date.parse('2026-01-01T08:00:00.000Z');
const cities = ['杭州', '成都', '上海', '广州', '北京', '西安', '武汉'];
const topics = ['住宿上限', '餐补标准', '机票舱位', '市内交通', '报销时限', '超标审批'];
const clause =
  '国内差旅住宿按城市分档，超出部分由本人承担；确有需要的，出发前提交说明，由直属主管在系统里批准后可以报销。';
const paragraph =
  '**结论**：住宿按 `TRAVEL-07` 执行，每晚上限 650 元。超出部分需要主管批准，并在备注里写明原因。\n餐补按出差天数计算，当天往返的不计。\n';

const pick = <T>(list: readonly T[], index: number) => list[index % list.length]!;

export const runs = Array.from({ length: 12 }, (_, index) => ({
  id: `run_${1042 - index}`,
  title: `${pick(cities, index)}出差 · ${pick(topics, index)}`,
}));

export function historyOf(runId: string): Message[] {
  return Array.from({ length: MESSAGES }, (_, index) =>
    index % 2 === 0
      ? {
          id: `${runId}_m${index}`,
          role: 'user',
          text: `${pick(cities, index)}的${pick(topics, index)}是多少？`,
        }
      : { id: `${runId}_m${index}`, role: 'agent', text: paragraph.repeat(1 + (index % 5)) },
  );
}

/** 每一步带约 2 KB 的检索结果，和真实的知识库工具差不多 */
function entriesOf(): Entry[] {
  const entries: Entry[] = [{ type: 'run.started', data: {} }];
  for (let index = 0; index < STEPS; index += 1) {
    const call_id = `call_${index}`;
    const query = `${pick(cities, index)} ${pick(topics, index)}`;
    entries.push(
      {
        type: 'tool.requested',
        data: { call_id, name: 'search_docs', arguments: { query, page: index } },
      },
      {
        type: 'tool.completed',
        data: {
          call_id,
          result: {
            hits: Array.from({ length: 8 }, (_, hit) => ({
              id: `TRAVEL-${index}-${hit}`,
              score: 1 / (hit + 1),
              text: `${pick(topics, index + hit)}：${clause}${clause}`,
            })),
          },
        },
      },
    );
  }
  return entries;
}

export function createFakeGateway() {
  const open = new Map<string, (events: readonly AgentEvent[]) => void>();
  /** 回答过的片段。真实服务里它们在数据库，断线重连时补发 */
  const replies = new Map<string, Entry[]>();

  const numbered = (runId: string, entries: readonly Entry[], from: number) =>
    entries.map((entry, index) => ({
      ...entry,
      seq: from + index,
      run_id: runId,
      at: new Date(origin + (from + index) * 40).toISOString(),
    }));

  const connect: Connect = (runId, afterSeq, onEvents) => {
    const timer = setTimeout(() => {
      const events = numbered(runId, [...entriesOf(), ...(replies.get(runId) ?? [])], 1);
      onEvents(events.slice(afterSeq));
      open.set(runId, onEvents);
    }, 30);
    return () => {
      clearTimeout(timer);
      if (open.get(runId) === onEvents) open.delete(runId);
    };
  };

  /** 让这次运行再回答一段，片段一个一个到。返回停止函数 */
  function reply(runId: string, onEnd: () => void = () => {}): () => void {
    const said = replies.get(runId) ?? [];
    replies.set(runId, said);
    const message_id = `answer_${said.length}`;
    const text = paragraph.repeat(200);
    const started = performance.now();
    let sent = 0;
    const timer = setInterval(() => {
      // 按时间算应该到第几片。主线程忙的时候，攒下的几片会在同一个任务里一起到，和用 fetch 读流一样
      const due = Math.min(
        PIECES,
        Math.floor(((performance.now() - started) / 1000) * PIECES_PER_SECOND),
      );
      while (sent < due) {
        const data = { message_id, delta: text.slice(sent * 6, sent * 6 + 6) };
        const seq = 2 + STEPS * 2 + said.length;
        said.push({ type: 'message.delta', data });
        open.get(runId)?.(numbered(runId, [{ type: 'message.delta', data }], seq));
        sent += 1;
      }
      if (sent < PIECES) return;
      clearInterval(timer);
      onEnd();
    }, 4);
    return () => clearInterval(timer);
  }

  return { connect, reply };
}
