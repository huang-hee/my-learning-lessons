import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import type * as EngineModule from '../solution/src/execution.ts';
import type { ExecuteStep } from '../solution/src/execution.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;
const { createExecution, initialExecution } = (await import(
  join(target, 'src', 'execution.ts')
)) as typeof EngineModule;

const graph = {
  nodes: [{ id: 'B' }, { id: 'D' }, { id: 'C' }, { id: 'A' }, { id: 'E' }],
  edges: [
    { source: 'A', target: 'B' },
    { source: 'A', target: 'C' },
    { source: 'B', target: 'D' },
    { source: 'C', target: 'D' },
    { source: 'D', target: 'E' },
  ],
};

function observe(definition = graph) {
  const snapshots = [initialExecution(definition)];
  const runner = createExecution(definition, (state) => snapshots.push(state));
  return { runner, snapshots, current: () => snapshots.at(-1)! };
}

function deferred() {
  let resolve!: (output: string) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function check(actual: unknown, expected: unknown, what: string) {
  expect(
    actual,
    `发生了什么：${what}\n期望：${JSON.stringify(expected)}\n实际：${JSON.stringify(actual)}`,
  ).toEqual(expected);
}

function scenario(name: string, body: () => Promise<void>) {
  test(name, async () => {
    try {
      await body();
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('发生了什么：')) throw error;
      throw new Error(
        `发生了什么：${name}时执行程序抛错\n期望：能读取状态或继续操作\n实际：${String(error)}`,
        { cause: error },
      );
    }
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

scenario('步骤真正返回后才标为已完成，旧快照保留原状态', async () => {
  const { runner, current, snapshots } = observe({ nodes: [{ id: 'A' }], edges: [] });
  const result = deferred();
  const task = runner.start(() => result.promise);
  const before = current();
  const recorded = before.events.map((event) => ({ ...event }));
  check(before.steps['A']!.status, 'running', '步骤尚未返回时查看节点状态');
  check(
    before.events.find(({ stepId, status }) => stepId === 'A' && status === 'running')?.attempt,
    1,
    '步骤尚未返回时，检查记录中的 A 执行中事件是否标为第 1 次尝试',
  );
  result.resolve('实际输出');
  await task;
  check(current().steps['A']!.output, '实际输出', '步骤完成后查看产物');
  check(before.steps['A']!.status, 'running', '步骤完成后重新读旧快照');
  check(before.events, recorded, '步骤完成后重新读旧快照的事件，检查事件数组是否被原地修改');
  check(snapshots[0]!.steps['A']!.status, 'pending', '步骤开始后重新读初始快照');
  check(snapshots[0]!.events, [], '步骤开始后重新读初始快照的空事件列表');
  check(
    current()
      .events.filter(({ stepId, status }) => stepId === 'A' && status !== 'pending')
      .map(({ status, attempt }) => ({ status, attempt })),
    [
      { status: 'running', attempt: 1 },
      { status: 'completed', attempt: 1 },
    ],
    '步骤完成后，检查 A 从执行中到已完成的记录及尝试次数',
  );
});

scenario('节点按依赖就绪执行，并且只收到直接上游的产物', async () => {
  const { runner, current } = observe();
  const recorded = new Map<string, Record<string, string>>();
  await runner.start(({ stepId, inputs }) => {
    recorded.set(stepId, inputs);
    return Promise.resolve(`!${stepId}`);
  });
  check(recorded.get('A'), {}, '查看无上游节点收到的数据');
  check(recorded.get('B'), { A: '!A' }, '查看分支节点收到的数据');
  check(recorded.get('D'), { B: '!B', C: '!C' }, '查看汇合节点收到的数据');
  check(current().status, 'completed', '等待全部节点完成');
});

scenario('上游失败后阻断后代，另一条分支仍可完成', async () => {
  const { runner, current } = observe();
  const called: string[] = [];
  await runner.start(({ stepId }) => {
    called.push(stepId);
    if (stepId === 'B') throw new Error('暂不可用');
    return Promise.resolve(stepId);
  });
  const state = current();
  check(state.steps['B']!.status, 'failed', '查看抛错节点');
  check(state.steps['C']!.status, 'completed', '查看无关的分支节点');
  check(state.steps['D']!.status, 'blocked', '查看直接依赖失败节点的汇合节点');
  check(state.steps['E']!.status, 'blocked', '查看间接依赖失败节点的尾部节点');
  check(
    called.filter((id) => id === 'D' || id === 'E'),
    [],
    '检查被阻断节点是否真的未执行',
  );
  check(state.status, 'failed', '等待无关分支结束后查看整轮状态');
});

scenario('重试失败节点时保留已完成的产物，只补跑失败节点与解阻节点', async () => {
  const { runner, current } = observe();
  const calls: string[] = [];
  const executor: ExecuteStep = ({ stepId, attempt, inputs }) => {
    calls.push(`${stepId}:${attempt}`);
    if (stepId === 'B' && attempt === 1) throw new Error('暂不可用');
    if (stepId === 'D') check(inputs, { B: 'B2', C: 'C1' }, '检查解阻后读取的两份产物');
    return Promise.resolve(`${stepId}${attempt}`);
  };
  await runner.start(executor);
  const failed = current();
  calls.length = 0;
  await runner.retry('D', executor);
  check(calls, [], '尝试重试被阻断节点');
  await runner.retry('B', executor);
  check(calls, ['B:2', 'D:1', 'E:1'], '重试后查看实际执行的节点与次数');
  check(current().steps['C']!.output, 'C1', '查看独立分支已经保存的产物');
  check(current().runId, failed.runId, '查看重试前后的运行编号');
  check(current().status, 'completed', '等待重试流程完成');
  check(
    current()
      .events.filter(({ stepId, status }) => stepId === 'B' && status !== 'pending')
      .map(({ status, attempt }) => ({ status, attempt })),
    [
      { status: 'running', attempt: 1 },
      { status: 'failed', attempt: 1 },
      { status: 'running', attempt: 2 },
      { status: 'completed', attempt: 2 },
    ],
    '检查 B 首次失败与重试成功的记录及尝试次数',
  );

  const twoFailures = observe();
  const splitExecutor: ExecuteStep = ({ stepId, attempt }) => {
    calls.push(`${stepId}:${attempt}`);
    if ((stepId === 'B' || stepId === 'C') && attempt === 1) throw new Error('暂不可用');
    return Promise.resolve(stepId);
  };
  await twoFailures.runner.start(splitExecutor);
  calls.length = 0;
  await twoFailures.runner.retry('B', splitExecutor);
  const afterRetry = twoFailures.current();
  check(calls, ['B:2'], '两个独立上游都失败时，只重试选中的 B');
  check(afterRetry.steps['C']!.status, 'failed', '只重试 B 后检查另一个失败节点 C');
  check(afterRetry.steps['D']!.status, 'blocked', '只重试 B 后检查仍缺 C 的汇合节点');
});

scenario('取消通知正在运行的步骤，保留已有产物并停止派发', async () => {
  const { runner, current } = observe({
    nodes: [{ id: 'C' }, { id: 'B' }, { id: 'A' }],
    edges: [
      { source: 'A', target: 'B' },
      { source: 'B', target: 'C' },
    ],
  });
  const started = deferred();
  const stop = deferred();
  const called: string[] = [];
  let activeSignal: AbortSignal | undefined;
  const work = runner.start(({ stepId, signal }) => {
    called.push(stepId);
    if (stepId === 'A') return Promise.resolve('已读取');
    activeSignal = signal;
    signal.addEventListener('abort', () => stop.reject(new Error('中断')), { once: true });
    started.resolve('');
    return stop.promise;
  });
  await Promise.race([started.promise, work]);
  runner.cancel();
  stop.resolve('兜底');
  await work;
  const state = current();
  check(activeSignal?.aborted, true, '取消之后查看步骤收到的信号');
  check(state.status, 'cancelled', '等待步骤响应取消后查看整轮状态');
  check(state.steps['A']!.output, '已读取', '取消后查看已完成步骤的产物');
  check(state.steps['B']!.status, 'cancelled', '查看已发出的步骤最终状态');
  check(state.steps['C']!.status, 'cancelled', '查看未开始的步骤最终状态');
  check(
    state.events
      .filter(({ status }) => status === 'cancelled')
      .map(({ stepId }) => stepId)
      .sort(),
    ['B', 'C'],
    '检查正在执行和未开始的节点是否各记录一次取消事件',
  );
  check(called, ['A', 'B'], '检查取消后仍未派发的节点');
});

scenario('取消后旧步骤迟到的成功或异常都无法覆盖新运行', async () => {
  for (const rejects of [false, true]) {
    const { runner, current } = observe({ nodes: [{ id: 'A' }], edges: [] });
    const old = deferred();
    const next = deferred();
    const first = runner.start(() => old.promise);
    runner.cancel();
    const second = runner.start(() => next.promise);
    if (rejects) old.reject(new Error('旧错误'));
    else old.resolve('旧输出');
    await first;
    const ongoing = current();
    next.resolve('新输出');
    await second;
    check(ongoing.runId, 2, '旧步骤返回后查看正在进行的运行编号');
    check(ongoing.steps['A']!.status, 'running', '旧步骤返回后查看新节点状态');
    check(ongoing.steps['A']!.output, undefined, '旧步骤返回后查看新节点产物');
    check(current().steps['A']!.output, '新输出', '新步骤返回后查看产物');
  }
});

scenario('重复开始不会派发第二轮，完成后可以开始新一轮', async () => {
  const { runner, current } = observe({ nodes: [{ id: 'A' }], edges: [] });
  const result = deferred();
  let calls = 0;
  const executor = () => {
    calls += 1;
    return result.promise;
  };
  const first = runner.start(executor);
  void runner.start(executor);
  check(calls, 1, '同一时刻连续开始两次');
  result.resolve('已完成');
  await first;
  await runner.start(executor);
  check(calls, 2, '前一轮完成后开始新一轮');
  check(current().runId, 2, '查看第二轮编号');
});

scenario('页面按运行状态更新画布与草稿', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const { container } = render(<App />);
  const node = (id: string) =>
    container.querySelector(`.react-flow__node[data-id="${id}"] .step-status`);
  check(node('policy')?.textContent, '待执行', '查看画布中的起始节点');
  fireEvent.click(screen.getByRole('button', { name: '开始运行' }));
  check(node('policy')?.textContent, '执行中 · 第 1 次', '开始后查看画布中的起始节点');
  await act(() => vi.runAllTimersAsync());
  check(node('draft')?.textContent, '已完成 · 第 1 次', '运行后查看画布中的汇合节点');
  check(
    container.querySelector('.draft')?.textContent,
    '各位同事：适用范围为国内出差。 住宿上限为每晚 650 元（travel/expense-policy v2）。',
    '查看最终草稿是否使用了两项核对结果',
  );
});
