import { summarizeRequests } from './operationsChecks';

type Verification = {
  passed: boolean;
  evidence: string;
};

type Fault = {
  detected: boolean;
  evidence: string;
  recover: () => Verification;
};

type RollbackConfig = {
  readable: number[];
  writeSchema: number | null;
};

function resumeAfter(cursor: number, history: number[]) {
  return [...new Set(history.filter((seq) => seq > cursor))].sort((a, b) => a - b);
}

function deliver(effects: Set<string>, events: string[]) {
  for (const event of events) effects.add(event);
}

function acceptsBeforeDeadline(durationMs: number, deadlineMs: number) {
  return durationMs <= deadlineMs;
}

function sendWithinBuffer(backlog: number[], capacity: number) {
  return { buffered: backlog.slice(0, capacity), dropped: backlog.length > capacity };
}

export const drills = [
  {
    name: '断线恢复',
    action: '补充恢复后的幂等与审计断言。',
    timings: { fault: 180, recover: 128 },
    run(): Fault {
      const history = [1, 2, 3, 4, 5];
      const received = history.slice(0, 2);
      const cursor = received.at(-1) ?? 0;
      const missed = history.length - cursor;
      return {
        detected: missed > 0,
        evidence: `连接在序号 ${cursor} 后中断，服务端又记录了 ${missed} 个事件。`,
        recover() {
          const replay = resumeAfter(cursor, history);
          const restored = [...received, ...replay];
          const passed =
            restored.length === history.length && restored.every((seq, index) => seq === index + 1);
          return {
            passed,
            evidence: `从序号 ${cursor} 续传了 ${replay.length} 个事件，恢复后序号为 ${restored.join('、')}。`,
          };
        },
      };
    },
  },
  {
    name: '重复投递',
    action: '用同一事件 ID 重投并检查审计，确认业务副作用仍只有一次。',
    timings: { fault: 130, recover: 117 },
    run(): Fault {
      const traffic = ['evt-1', 'evt-1', 'evt-1'];
      const distinct = new Set(traffic);
      return {
        detected: distinct.size < traffic.length,
        evidence: `收到了 ${traffic.length} 次投递，只有 ${distinct.size} 个不同事件 ID。`,
        recover() {
          const effects = new Set<string>();
          deliver(effects, traffic);
          deliver(effects, ['evt-1']);
          return {
            passed: effects.size === distinct.size && effects.has('evt-1'),
            evidence: `按事件 ID 去重后再次重投，同一个回执只产生了 ${effects.size} 次业务写入。`,
          };
        },
      };
    },
  },
  {
    name: '请求超时',
    action: '在限时内按原请求标识重试，并核对超时与业务完成是否重复计数。',
    timings: { fault: 800, recover: 207 },
    run(): Fault {
      const deadline = 800;
      const initial = 950;
      const retry = 207;
      const effects = new Set<string>();
      return {
        detected: !acceptsBeforeDeadline(initial, deadline),
        evidence: `预计应答 ${initial} ms，客户端达到 ${deadline} ms 的截止时间时仍未收到应答。`,
        recover() {
          const retryPassed = acceptsBeforeDeadline(retry, deadline);
          if (retryPassed) deliver(effects, ['req-timeout']);
          deliver(effects, ['req-timeout']);
          return {
            passed: retryPassed && effects.size === 1,
            evidence: `同标识重试在 ${retry} ms 内收到应答；先前迟到的请求与重试共留下 ${effects.size} 次业务效果。`,
          };
        },
      };
    },
  },
  {
    name: '慢客户端',
    action: '为慢连接限制积压，监控主动断开后的续传与隔离。',
    timings: { fault: 420, recover: 189 },
    run(): Fault {
      const history = [1, 2, 3, 4, 5, 6];
      const sent = 1;
      const pending = resumeAfter(sent, history);
      const capacity = 3;
      const stalled = sendWithinBuffer(pending, capacity);
      return {
        detected: stalled.dropped,
        evidence: `慢连接积压了 ${pending.length} 个事件，发送队列上限为 ${capacity}，触发断开。`,
        recover() {
          const healthy = sendWithinBuffer([history.length], capacity);
          const groups = Array.from({ length: Math.ceil(pending.length / capacity) }, (_, index) =>
            sendWithinBuffer(pending.slice(index * capacity, (index + 1) * capacity), capacity),
          );
          const recovered = groups.flatMap(({ buffered }) => buffered);
          return {
            passed:
              !healthy.dropped &&
              groups.every(({ dropped }) => !dropped) &&
              recovered.length === pending.length &&
              recovered.every((seq, index) => seq === pending[index]),
            evidence: `从序号 ${sent} 分 ${groups.length} 批补发 ${recovered.length} 个事件；健康连接收到新事件。`,
          };
        },
      };
    },
  },
  {
    name: '服务重启',
    action: '演练进程丢失后的租约恢复，核对重启前后仍使用同一工单。',
    timings: { fault: 312, recover: 231 },
    run(): Fault {
      const durableQueue = ['job-1'];
      const before = new Set(durableQueue);
      const after = new Set<string>();
      return {
        detected: before.size > after.size && durableQueue.length > 0,
        evidence: `模拟重启清除了 ${before.size - after.size} 个进程内任务，持久队列仍保留 ${durableQueue.length} 个。`,
        recover() {
          const resumed = new Set(durableQueue);
          const effects = new Set<string>();
          deliver(effects, [...resumed, ...before]);
          return {
            passed: after.size === 0 && resumed.has('job-1') && effects.size === 1,
            evidence: `新进程恢复了 ${resumed.size} 个任务，补跑和迟到的旧进程提交共留下 ${effects.size} 张工单。`,
          };
        },
      };
    },
  },
  {
    name: '回滚',
    action: '保留兼容的前一配置，回滚后读回原会话，再创建并读回新会话。',
    timings: { fault: 210, recover: 170 },
    run(previous: RollbackConfig = { readable: [1], writeSchema: 1 }): Fault {
      const original = { id: 'session-1', title: '原会话', schema: 1 };
      const candidate = { name: 'v2', readable: [2] };
      return {
        detected: !candidate.readable.includes(original.schema),
        evidence: `新配置 ${candidate.name} 无法读取已持久化的 v${original.schema} 记录，冒烟失败。`,
        recover() {
          const records = new Map([[original.id, original]]);
          function readSession(id: string) {
            const record = records.get(id);
            return record && previous.readable.includes(record.schema) ? record : undefined;
          }

          if (readSession(original.id)?.title !== original.title) {
            return { passed: false, evidence: '切回 v1 后，仍无法读回原会话。' };
          }
          if (previous.writeSchema === null) {
            return { passed: false, evidence: '切回 v1 后，已读回原会话，但无法创建新会话。' };
          }

          const created = { id: 'session-2', title: '回滚后新会话', schema: previous.writeSchema };
          records.set(created.id, created);
          const passed = readSession(created.id)?.title === created.title;
          return {
            passed,
            evidence: passed
              ? '切回 v1 后，已读回原会话，并成功创建和读回新会话。'
              : '切回 v1 后，已读回原会话并创建新会话，但无法读回新会话。',
          };
        },
      };
    },
  },
] as const;

export type Drill = (typeof drills)[number];

function report(drill: Drill, verification: Verification) {
  const baseline = Array.from({ length: 18 }, (_, index) => ({
    runId: index + 1,
    startMs: index * 75,
    durationMs: 112 + (index % 5) * 12,
    correct: true,
    costMicros: 500,
  }));
  const fault = {
    runId: 19,
    startMs: 1300,
    durationMs: drill.timings.fault,
    correct: false,
    costMicros: 1100,
  };
  const retry = {
    runId: fault.runId,
    startMs: fault.startMs + fault.durationMs,
    durationMs: drill.timings.recover,
    correct: verification.passed,
    costMicros: 900,
  };
  const requests = [...baseline, fault, retry];
  const count = requests.length;
  const windowMs = Math.max(...requests.map(({ startMs, durationMs }) => startMs + durationMs));
  const peak = Math.max(
    ...requests.map(
      (request) =>
        requests.filter(
          ({ startMs, durationMs }) =>
            startMs <= request.startMs && request.startMs < startMs + durationMs,
        ).length,
    ),
  );
  const metrics = summarizeRequests(
    requests.map(({ correct, durationMs }) =>
      correct ? { kind: 'correct', durationMs } : { kind: 'failed' },
    ),
  );
  const micros = requests.reduce((total, request) => total + request.costMicros, 1000);
  const completions = new Set(requests.filter(({ correct }) => correct).map(({ runId }) => runId))
    .size;
  return {
    count,
    peak,
    windowMs,
    rate: (count * 1000) / windowMs,
    metrics,
    total: micros / 1_000_000,
    unitCost: completions ? micros / 1_000_000 / completions : undefined,
    completions,
  };
}

export function startDrill(drill: Drill) {
  const fault = drill.run();
  return { drill, fault };
}

export function checkRecovery(run: ReturnType<typeof startDrill>) {
  const verification = run.fault.recover();
  return { verification, report: report(run.drill, verification) };
}
