import type { AgentEvent } from './events.ts';

type Entry = AgentEvent extends infer Event
  ? Event extends AgentEvent
    ? Omit<Event, 'seq' | 'run_id' | 'at'>
    : never
  : never;

export const origin = Date.parse('2026-01-01T08:00:00.000Z');

/** 样本事件：每一项是「任务开始后多少毫秒」和事件本身，序号按顺序编 */
function record(runId: string, entries: readonly (readonly [number, Entry])[]): AgentEvent[] {
  return entries.map(([elapsed, event], index) => ({
    ...event,
    seq: index + 1,
    run_id: runId,
    at: new Date(origin + elapsed).toISOString(),
  }));
}

const calculator = {
  type: 'tool.requested',
  data: { call_id: 'call_calc', name: 'calculator', arguments: { expression: '650 * 2' } },
} as const;

const note = {
  call_id: 'call_note',
  name: 'save_note',
  arguments: { title: '差旅制度核对', content: '制度第 2 版：住宿每晚 650 元，两晚合计 1300 元。' },
};

const travelReply = '两晚合计 1300 元，已保存核对笔记。';

export type Recording = {
  id: string;
  title: string;
  description: string;
  /** 打开页面时已经收到几条 */
  initialCount: number;
  /** 按到达顺序排列，可以混着子任务的事件 */
  events: readonly AgentEvent[];
  /** 工具调用另起了一个任务时，call_id 对应的 run_id */
  children?: Readonly<Record<string, string>>;
};

// region parallel
/** 两个调用时间重叠，第三个调用把工作交给另一个任务 */
function parallelEvents(): AgentEvent[] {
  const parent = record('run_compare', [
    [0, { type: 'run.started', data: {} }],
    [
      200,
      {
        type: 'tool.requested',
        data: { call_id: 'call_rate', name: 'calculator', arguments: { expression: '650 * 3' } },
      },
    ],
    [
      250,
      {
        type: 'tool.requested',
        data: { call_id: 'call_wait', name: 'slow_task', arguments: { seconds: 1 } },
      },
    ],
    [900, { type: 'tool.completed', data: { call_id: 'call_rate', result: { value: 1950 } } }],
    [
      1000,
      {
        type: 'tool.requested',
        data: { call_id: 'call_sub', name: 'delegate', arguments: { goal: '复核城市档位' } },
      },
    ],
    [1300, { type: 'tool.completed', data: { call_id: 'call_wait', result: { done: true } } }],
    [
      1900,
      { type: 'tool.completed', data: { call_id: 'call_sub', result: { run_id: 'run_check' } } },
    ],
    [2100, { type: 'run.completed', data: { output: '三晚合计 1950 元，档位已复核。' } }],
  ]);
  const child = record('run_check', [
    [1050, { type: 'run.started', data: {} }],
    [
      1100,
      {
        type: 'tool.requested',
        data: { call_id: 'call_rate', name: 'calculator', arguments: { expression: '1950 / 3' } },
      },
    ],
    [1500, { type: 'tool.completed', data: { call_id: 'call_rate', result: { value: 650 } } }],
    [1800, { type: 'run.completed', data: { output: '每晚 650 元，符合第 2 版上限。' } }],
  ]);
  return [...parent, ...child].sort((left, right) => left.at.localeCompare(right.at));
}
// endregion parallel

/** 一个任务里连着调用 steps 次计算器 */
export function longRun(runId: string, steps: number): AgentEvent[] {
  const entries: [number, Entry][] = [[0, { type: 'run.started', data: {} }]];
  for (let index = 0; index < steps; index += 1) {
    const callId = `call_${index + 1}`;
    entries.push(
      [
        index * 100 + 10,
        {
          type: 'tool.requested',
          data: {
            call_id: callId,
            name: 'calculator',
            arguments: { expression: `650 * ${index}` },
          },
        },
      ],
      [
        index * 100 + 70,
        { type: 'tool.completed', data: { call_id: callId, result: { value: 650 * index } } },
      ],
    );
  }
  return record(runId, entries);
}

export const recordings: readonly [Recording, Recording, Recording, ...Recording[]] = [
  {
    id: 'run_travel',
    title: '核算两晚住宿',
    description: 'travel/expense-policy 第 2 版 · 每晚 650 元',
    initialCount: 5,
    events: record('run_travel', [
      [0, { type: 'run.started', data: {} }],
      [200, calculator],
      [450, { type: 'tool.completed', data: { call_id: 'call_calc', result: { value: 1300 } } }],
      [600, { type: 'tool.requested', data: note }],
      [750, { type: 'tool.approval_required', data: note }],
      [
        2250,
        {
          type: 'tool.approval_resolved',
          data: { call_id: note.call_id, decision: 'approve', arguments: note.arguments },
        },
      ],
      [
        2600,
        {
          type: 'tool.completed',
          data: { call_id: note.call_id, result: { note_id: 'note_travel' } },
        },
      ],
      [2750, { type: 'message.delta', data: { message_id: 'msg_travel', delta: travelReply } }],
      [
        2880,
        {
          type: 'message.completed',
          data: { message_id: 'msg_travel', content: travelReply },
        },
      ],
      [3000, { type: 'run.completed', data: { output: travelReply } }],
    ]),
  },
  {
    id: 'run_cancelled',
    title: '取消住宿核对',
    description: '请求写入笔记后取消 · 观察提前结束',
    initialCount: 4,
    events: record('run_cancelled', [
      [0, { type: 'run.started', data: {} }],
      [200, { type: 'tool.requested', data: note }],
      [350, { type: 'tool.approval_required', data: note }],
      [900, { type: 'run.cancelled', data: {} }],
    ]),
  },
  {
    id: 'run_failed',
    title: '核对失败',
    description: '工具超时 · 检查工具与任务终态',
    initialCount: 4,
    events: record('run_failed', [
      [0, { type: 'run.started', data: {} }],
      [
        200,
        {
          type: 'tool.requested',
          data: { call_id: 'call_slow', name: 'slow_task', arguments: { seconds: 5 } },
        },
      ],
      [
        1200,
        {
          type: 'tool.failed',
          data: {
            call_id: 'call_slow',
            error: { code: 'tool_timeout', message: '等候工具结果超时' },
          },
        },
      ],
      [
        1200,
        {
          type: 'run.failed',
          data: { error: { code: 'tool_timeout', message: '任务因工具超时而失败' } },
        },
      ],
    ]),
  },
  {
    id: 'run_compare',
    title: '并行核算与子任务',
    description: '两个调用时间重叠 · 第三个交给子任务',
    initialCount: 7,
    events: parallelEvents(),
    children: { call_sub: 'run_check' },
  },
  {
    id: 'run_long',
    title: '批量核算 1000 次',
    description: '两千条事件 · 看长列表和跟随',
    initialCount: 1801,
    events: longRun('run_long', 1000),
  },
  {
    id: 'run_lost',
    title: '日志少了一条',
    description: '服务端也没有第 3 条 · 看补不上时怎么收场',
    initialCount: 3,
    events: record('run_lost', [
      [0, { type: 'run.started', data: {} }],
      [200, calculator],
      [450, { type: 'tool.completed', data: { call_id: 'call_calc', result: { value: 1300 } } }],
      [
        600,
        { type: 'message.completed', data: { message_id: 'msg_lost', content: '合计 1300 元。' } },
      ],
      [700, { type: 'run.completed', data: { output: '合计 1300 元。' } }],
    ]).filter((event) => event.seq !== 3),
  },
];
