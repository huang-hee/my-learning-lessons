// 浏览器里的模拟服务端：保存事件，按规格裁定每一次提交。这个文件是现成的，练习里不用改。
import type { ApprovalBody, ApprovalKey, Fields, Reply, ReviewAgent } from './contracts.ts';
import type { AgentEvent } from './events.ts';
import { buildTimeline } from './timeline.ts';

// region options
export type EventInput = {
  [Kind in AgentEvent['type']]: Pick<Extract<AgentEvent, { type: Kind }>, 'type' | 'data'>;
}[AgentEvent['type']];

export type ServerOptions = {
  events: readonly AgentEvent[];
  /** 服务端的时间，到没到期只看它 */
  now: () => number;
  /** request：请求在路上；execute：工具在执行 */
  wait: (what: 'request' | 'execute') => Promise<void>;
  /** 到 atMs 这个时刻执行 run，返回取消的函数 */
  wakeAt?: (atMs: number, run: () => void) => () => void;
  account?: string;
  onChange?: (events: readonly AgentEvent[]) => void;
};
// endregion options

export type Server = ReturnType<typeof createServer>;

export function createServer(options: ServerOptions) {
  const { events, now, wait, wakeAt, onChange, account = 'reviewer' } = options;
  const log: AgentEvent[] = [...events];
  const listeners = new Set<() => void>();
  const requests: { key: ApprovalKey; body: ApprovalBody }[] = [];
  let lost: 'request' | 'response' | null = null;
  let cancelAlarm: (() => void) | undefined;

  function append(runId: string, ...inputs: EventInput[]) {
    for (const input of inputs) {
      const seq = Math.max(0, ...log.filter((e) => e.run_id === runId).map((e) => e.seq)) + 1;
      log.push({ ...input, seq, run_id: runId, at: new Date(now()).toISOString() });
    }
    onChange?.(log);
    schedule();
  }

  const notify = () => listeners.forEach((listener) => listener());
  const ofCall = (key: ApprovalKey) =>
    log.filter(
      (event) =>
        event.run_id === key.run_id &&
        'call_id' in event.data &&
        event.data.call_id === key.call_id,
    );

  // region expire
  /** 有期限、还没有决定的确认 */
  function openDeadlines() {
    return log.flatMap((event) => {
      if (event.type !== 'tool.approval_required' || !event.data.expires_at) return [];
      const { call_id, arguments: args, expires_at } = event.data;
      const tool = buildTimeline(event.run_id, log).tools.find((item) => item.callId === call_id);
      if (tool?.status !== 'waiting_approval') return [];
      return [{ key: { run_id: event.run_id, call_id }, args, atMs: Date.parse(expires_at) }];
    });
  }

  /** 到期的确认按拒绝写入。读事件和提交决定之前也先跑一遍，谁先写进去就以谁为准 */
  function expireDue() {
    for (const { key, args, atMs } of openDeadlines()) {
      if (now() < atMs) continue;
      resolve(key, { decision: 'reject' }, args as Fields, 'expired');
      finish(key, null);
    }
  }

  /** 给最近的一个期限定闹钟，到点写入结果，再通知页面 */
  function schedule() {
    cancelAlarm?.();
    const next = Math.min(...openDeadlines().map((item) => item.atMs));
    if (next === Infinity) return;
    cancelAlarm = wakeAt?.(next, () => {
      expireDue();
      notify();
    });
  }
  // endregion expire

  function resolve(key: ApprovalKey, body: ApprovalBody, original: Fields, reason?: 'expired') {
    append(key.run_id, {
      type: 'tool.approval_resolved',
      data: {
        call_id: key.call_id,
        decision: body.decision,
        arguments: (body.decision === 'approve' && body.arguments) || original,
        ...(reason && { reason }),
      },
    });
  }

  function finish(key: ApprovalKey, result: object | null) {
    const { call_id } = key;
    append(
      key.run_id,
      result
        ? { type: 'tool.completed', data: { call_id, result } }
        : {
            type: 'tool.failed',
            data: { call_id, error: { code: 'tool_rejected', message: '审核人没有同意' } },
          },
      { type: 'run.completed', data: { output: result ? '操作已完成。' : '已跳过这一步。' } },
    );
  }

  // region commit
  function commit(key: ApprovalKey, body: ApprovalBody): Reply {
    expireDue();
    const events = ofCall(key);
    const asked = events.find((event) => event.type === 'tool.approval_required');
    if (!asked) return { status: 404, code: 'not_found' };

    const previous = events.find((event) => event.type === 'tool.approval_resolved');
    if (previous) {
      return previous.data.decision === body.decision
        ? { status: 200 }
        : { status: 409, code: 'approval_conflict' };
    }
    if (buildTimeline(key.run_id, log).status !== 'waiting_approval') {
      return { status: 409, code: 'run_not_waiting_approval' };
    }
    if (body.decision === 'approve' && Object.values(body.arguments ?? {}).includes('')) {
      return { status: 422, code: 'invalid_tool_arguments' };
    }
    resolve(key, body, asked.data.arguments as Fields);
    return { status: 200 };
  }
  // endregion commit

  async function execute(key: ApprovalKey, body: ApprovalBody) {
    await wait('execute');
    if (buildTimeline(key.run_id, log).status !== 'running') return;
    finish(key, body.decision === 'approve' ? { note_id: `note_${key.run_id.slice(4)}` } : null);
    notify();
  }

  const agent: ReviewAgent = {
    account,
    runIds: [...new Set(events.map((event) => event.run_id))],
    readEvents: (runId, afterSeq) => {
      expireDue();
      const later = log.filter((event) => event.run_id === runId && event.seq > afterSeq);
      return Promise.resolve(structuredClone(later));
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async approve(key, body) {
      requests.push(structuredClone({ key, body }));
      const lose = lost;
      lost = null;
      await wait('request');
      if (lose === 'request') throw new TypeError('连接中断');
      const before = log.length;
      const reply = commit(key, body);
      if (log.length > before && reply.status === 200) void execute(key, body);
      if (lose === 'response') throw new TypeError('连接中断');
      return reply;
    },
  };

  schedule();
  return {
    agent,
    requests,
    notify,
    append,
    /** 下一次提交断在路上：请求没送到，或者送到了但响应没回来 */
    loseNext: (what: 'request' | 'response') => void (lost = what),
    /** 另一位审核人的决定。不通知这个窗口，模拟它还没同步 */
    decideElsewhere(key: ApprovalKey, body: ApprovalBody) {
      if (commit(key, body).status === 200) void execute(key, body);
    },
  };
}
