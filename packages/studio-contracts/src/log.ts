import type { AnyRunEvent, RunLineage } from './index.ts';
import { containerOf } from './paths.ts';

/** 违反了哪一条 */
export type LogRule =
  /** 序号从 1 连续 */
  | 'seq'
  /** 第一条是 run.started，而且只有这一条 */
  | 'run_started'
  /** at 不倒退 */
  | 'time'
  /** 每条事件的 run_id 都和第一条的相同 */
  | 'run_id'
  /** 工作流运行和智能体运行各有各的事件，不混在一起 */
  | 'run_kind'
  /** 子运行的 parent 和 ancestry 对得上：上级是工作流运行才有 parent.node */
  | 'parent'
  /** 恰好一个终态事件，并且在最后 */
  | 'run_terminal'
  /** 节点事件的先后和 attempt，沿用的节点写得对不对 */
  | 'node_order'
  /** node.started 只出现在带 kind 的节点上 */
  | 'node_started_without_kind'
  /** 领取和租约：先过期才能重领，代数只增不减 */
  | 'lease'
  /** 重试的时间不早于失败的时间 */
  | 'retry_time'
  /** 一个等人的节点请求一次、决定一次，决定在给出的选项里 */
  | 'human'
  /** 容器的轮 */
  | 'iteration'
  /** 定时器先设后了结，恰好一次 */
  | 'timer'
  /** 到终态时留下了没了结的东西 */
  | 'unfinished'
  /** 不在任何一轮里的节点失败了、又没有走 error 出口，运行就不会是完成 */
  | 'run_outcome';

export interface LogIssue {
  rule: LogRule;
  /** 引起问题的事件的序号；整条日志是空的时没有 */
  seq?: number;
  message: string;
}

interface NodeState {
  phase: 'active' | 'retrying' | 'done';
  attempt: number;
  hasKind: boolean;
  /** 最近一次领取的代数，跨尝试也保留 */
  generation?: number;
  /** 被领走了，租约还没有过期 */
  leased?: boolean;
  human?: { decisions: readonly string[]; resolved: boolean };
}

const RUN_TERMINALS = new Set(['run.completed', 'run.failed', 'run.cancelled']);
/** 各种运行里不该出现的事件 */
const FOREIGN_EVENTS = {
  workflow: /^(message\.|tool\.|(context\.assembled|guard\.decided|skill\.loaded)$)/,
  agent: /^(node|timer|iteration|human)\./,
};

/**
 * 日志级的检查，返回空数组就是合规。单个事件合不合规由 validateRunEvent() 查，这里假定都查过了；
 * 不认识的事件类型只参与序号、时间、run_id、run_kind 和终态的检查。
 *
 * 不查这四样，它们由内核样例管：同一批里事件的先后；一轮的 status 和里面有没有节点失败是否相符；
 * item_count 和实际开的轮数；轮的下标是不是从 0 起、一个接一个。智能体运行里消息和工具事件的先后
 * 照 Agent Core 规格，由它的契约测试管。
 */
export function checkLog(events: readonly AnyRunEvent[]): LogIssue[] {
  const issues: LogIssue[] = [];
  const nodes = new Map<string, NodeState>();
  /** 键是「容器路径[下标]」，值是这一轮有没有结束 */
  const iterations = new Map<string, 'open' | 'closed'>();
  const timers = new Map<string, 'set' | 'fired' | 'cancelled'>();
  /** 局部运行里沿用旧结果的节点；不是局部运行时没有 */
  let pinnable: readonly string[] | undefined;
  /** 失败之后没有别的去处的节点，不含容器某一轮里的 */
  let failedNode: string | undefined;
  let previousSeq = 0;
  let previousAt = '';
  let terminal: string | undefined;
  const [first] = events;
  const runKind = first?.type === 'run.started' ? first.data.kind : undefined;

  for (const event of events) {
    const { seq, type, at } = event;
    const report = (rule: LogRule, message: string) => issues.push({ rule, seq, message });

    if (seq !== previousSeq + 1) report('seq', `序号应该是 ${previousSeq + 1}，实际是 ${seq}`);
    previousSeq = seq;
    // 固定三位毫秒、以 Z 结尾，字典序就是时间先后
    if (at < previousAt) report('time', `时间 ${at} 早于上一条的 ${previousAt}`);
    else previousAt = at;
    if (event.run_id !== first?.run_id) {
      report('run_id', `run_id 应该是 ${first?.run_id}，实际是 ${event.run_id}`);
    }
    if (terminal !== undefined) {
      report('run_terminal', `${terminal} 之后还有 ${type}`);
      continue;
    }
    if (event === first ? type !== 'run.started' : type === 'run.started') {
      report('run_started', '第一条应该是 run.started，并且只有这一条');
    }
    if (RUN_TERMINALS.has(type)) {
      terminal = type;
      reportUnfinished(report);
      if (type === 'run.completed' && failedNode !== undefined) {
        report('run_outcome', `节点 ${failedNode} 失败了，终态不该是 run.completed`);
      }
    } else if (runKind !== undefined && FOREIGN_EVENTS[runKind].test(type)) {
      const name = runKind === 'agent' ? '智能体' : '工作流';
      report('run_kind', `${name}运行的日志里不该有 ${type}`);
    } else {
      apply(event, report);
    }
  }

  const last = events.at(-1);
  if (last === undefined) issues.push({ rule: 'run_started', message: '日志是空的' });
  else if (terminal === undefined) {
    issues.push({ rule: 'run_terminal', seq: last.seq, message: '没有终态事件' });
  }
  return issues;

  type Report = (rule: LogRule, message: string) => void;

  function reportUnfinished(report: Report): void {
    for (const [path, { phase }] of nodes) {
      if (phase !== 'done') report('unfinished', `运行结束时节点 ${path} 还在途`);
    }
    for (const [id, state] of timers) {
      if (state === 'set') report('unfinished', `运行结束时定时器 ${id} 没有了结`);
    }
    for (const [key, state] of iterations) {
      if (state === 'open') report('unfinished', `运行结束时 ${key} 这一轮没有结束`);
    }
  }

  function apply(event: AnyRunEvent, report: Report): void {
    switch (event.type) {
      case 'run.started':
        if (event === first) checkParent(event.data, report);
        if (event.data.kind === 'workflow') pinnable ??= event.data.derived_from?.pinned;
        return;
      case 'node.scheduled': {
        const { node, attempt, kind } = event.data;
        checkIteration(node, event.type, report);
        const state = nodes.get(node);
        if (state?.phase === 'done') {
          report('node_order', `节点 ${node} 已经结束，不能再派发`);
          return;
        }
        if (state?.phase === 'active') {
          report('node_order', `节点 ${node} 还在途，不能再派发`);
          return;
        }
        const expected = (state?.attempt ?? 0) + 1;
        if (attempt !== expected) {
          report('node_order', `节点 ${node} 这次的 attempt 应该是 ${expected}，实际是 ${attempt}`);
        }
        nodes.set(node, {
          ...state,
          phase: 'active',
          attempt,
          hasKind: kind !== undefined,
          leased: false,
        });
        return;
      }
      case 'node.started': {
        const { node, attempt, generation } = event.data;
        const state = requireActive(node, event.type, report, attempt);
        if (state === undefined) return;
        if (!state.hasKind) {
          report(
            'node_started_without_kind',
            `节点 ${node} 派发时没有 kind，没有任务可领，不该有 node.started`,
          );
        }
        if (state.leased) {
          report('lease', `节点 ${node} 的租约还没有过期，不能再领`);
        }
        if (state.generation !== undefined && generation <= state.generation) {
          report(
            'lease',
            `节点 ${node} 上一次领取的 generation 是 ${state.generation}，这次是 ${generation}，没有变大`,
          );
        }
        state.leased = true;
        state.generation = generation;
        return;
      }
      case 'node.lease_expired': {
        const { node, attempt, generation } = event.data;
        const state = requireActive(node, event.type, report, attempt);
        if (state === undefined) return;
        if (!state.leased) report('lease', `节点 ${node} 没有被领走，不该有 node.lease_expired`);
        else if (generation !== state.generation) {
          report(
            'lease',
            `节点 ${node} 领走时的 generation 是 ${state.generation}，过期的写成 ${generation}`,
          );
        }
        state.leased = false;
        return;
      }
      case 'node.child_started':
        requireActive(event.data.node, event.type, report);
        return;
      case 'human.requested': {
        const { node, decisions } = event.data;
        const state = requireActive(node, event.type, report);
        if (state === undefined) return;
        if (state.human !== undefined) report('human', `节点 ${node} 已经请求过一次决定`);
        else state.human = { decisions: decisions.map(({ id }) => id), resolved: false };
        return;
      }
      case 'human.resolved': {
        const { node, decision } = event.data;
        const state = requireActive(node, event.type, report);
        if (state === undefined) return;
        const { human } = state;
        if (human === undefined || human.resolved) {
          report('human', `节点 ${node} ${human ? '已经决定过' : '没有请求过决定'}`);
          return;
        }
        if (!human.decisions.includes(decision)) {
          report('human', `节点 ${node} 的决定 ${decision} 不在给出的选项里`);
        }
        human.resolved = true;
        return;
      }
      case 'node.completed': {
        const { node, attempt, pinned } = event.data;
        if (pinned === true) {
          completePinned(node, attempt, report);
          return;
        }
        finish(node, requireActive(node, event.type, report, attempt), report);
        return;
      }
      case 'node.failed': {
        const { node, attempt, will_retry, retry_at, port } = event.data;
        const state = requireActive(node, event.type, report, attempt);
        if (retry_at !== undefined && retry_at < event.at) {
          report('retry_time', `节点 ${node} 的 retry_at 早于这条事件的 at`);
        }
        if (will_retry) {
          if (state !== undefined) state.phase = 'retrying';
          return;
        }
        if (port === undefined && containerOf(node) === undefined) failedNode ??= node;
        finish(node, state, report);
        return;
      }
      case 'node.cancelled': {
        const { node, attempt } = event.data;
        const state = nodes.get(node);
        if (state?.phase === 'retrying') {
          checkAttempt(node, state, attempt, report);
          finish(node, state, report);
        } else {
          finish(node, requireActive(node, event.type, report, attempt), report);
        }
        return;
      }
      case 'node.skipped': {
        const { node } = event.data;
        checkIteration(node, event.type, report);
        if (nodes.has(node)) report('node_order', `节点 ${node} 已经派发过或有了结论，不能再跳过`);
        else nodes.set(node, { phase: 'done', attempt: 0, hasKind: false });
        return;
      }
      case 'iteration.started': {
        const { node, index } = event.data;
        requireActive(node, event.type, report);
        const key = `${node}[${index}]`;
        if (iterations.has(key)) report('iteration', `${key} 这一轮已经开过`);
        else iterations.set(key, 'open');
        return;
      }
      case 'iteration.completed': {
        const { node, index } = event.data;
        requireActive(node, event.type, report);
        const key = `${node}[${index}]`;
        if (iterations.get(key) !== 'open') {
          report('iteration', `${key} 这一轮没有在进行，不能结束`);
          return;
        }
        for (const [path, { phase }] of nodes) {
          if (phase !== 'done' && path.startsWith(`${key}/`)) {
            report('iteration', `${key} 这一轮结束时节点 ${path} 还在途`);
          }
        }
        iterations.set(key, 'closed');
        return;
      }
      case 'timer.set': {
        const { timer_id, node, purpose } = event.data;
        // 重试的定时器设在 will_retry 的 node.failed 之后，这时节点在等重试；其余三种设在执行着的节点上
        if (purpose !== 'retry') requireActive(node, event.type, report);
        else if (nodes.get(node)?.phase !== 'retrying') {
          report('node_order', `节点 ${node} 没有在等重试，不该设重试的定时器`);
        }
        if (timers.has(timer_id)) report('timer', `定时器 ${timer_id} 已经设过`);
        else timers.set(timer_id, 'set');
        return;
      }
      case 'timer.fired':
      case 'timer.cancelled': {
        const { timer_id } = event.data;
        const state = timers.get(timer_id);
        if (state === undefined) report('timer', `定时器 ${timer_id} 没有设过`);
        else if (state !== 'set') report('timer', `定时器 ${timer_id} 已经了结`);
        else timers.set(timer_id, event.type === 'timer.fired' ? 'fired' : 'cancelled');
        return;
      }
    }
  }

  /** 上级是哪一种运行，看 ancestry 的最后一项；空数组和不写一样，都是没有上级 */
  function checkParent({ parent, ancestry }: RunLineage, report: Report): void {
    const upper = ancestry?.at(-1);
    if (parent === undefined || upper === undefined) {
      if (parent !== undefined) report('parent', '有 parent，ancestry 里却没有上级');
      else if (upper !== undefined) report('parent', '有 ancestry，却没有 parent');
    } else if (upper.kind === 'workflow' && parent.node === undefined) {
      report('parent', `上级 ${upper.name} 是工作流运行，parent 要写 node`);
    } else if (upper.kind === 'agent' && parent.node !== undefined) {
      report('parent', `上级 ${upper.name} 是智能体运行，parent 不写 node`);
    }
  }

  /** 局部运行沿用的节点没有派发过，一条完成事件就到终态 */
  function completePinned(node: string, attempt: number, report: Report): void {
    checkIteration(node, 'node.completed', report);
    if (pinnable === undefined) {
      report('node_order', `节点 ${node} 带 pinned，但 run.started 没有 derived_from`);
    } else if (!pinnable.includes(node)) {
      report('node_order', `节点 ${node} 带 pinned，但不在 derived_from.pinned 里`);
    }
    if (attempt !== 1) {
      report('node_order', `节点 ${node} 带 pinned，attempt 应该是 1，实际是 ${attempt}`);
    }
    const state = nodes.get(node);
    if (state === undefined) nodes.set(node, { phase: 'done', attempt, hasKind: false });
    else {
      report('node_order', `节点 ${node} 带 pinned，但已经派发过或有了结论`);
      finish(node, state, report);
    }
  }

  function requireActive(
    node: string,
    type: string,
    report: Report,
    attempt?: number,
  ): NodeState | undefined {
    checkIteration(node, type, report);
    const state = nodes.get(node);
    if (state?.phase !== 'active') {
      const now =
        state === undefined ? '没有派发过' : state.phase === 'done' ? '已经结束' : '在等重试';
      report('node_order', `节点 ${node} ${now}，不该有 ${type}`);
      return undefined;
    }
    if (attempt !== undefined) checkAttempt(node, state, attempt, report);
    return state;
  }

  function checkAttempt(node: string, state: NodeState, attempt: number, report: Report): void {
    if (attempt !== state.attempt) {
      report(
        'node_order',
        `节点 ${node} 正在第 ${state.attempt} 次尝试，事件里的 attempt 是 ${attempt}`,
      );
    }
  }

  function finish(node: string, state: NodeState | undefined, report: Report): void {
    if (state === undefined) return;
    state.phase = 'done';
    for (const [key, iteration] of iterations) {
      if (iteration === 'open' && key.startsWith(`${node}[`) && !key.includes(']/', node.length)) {
        report('iteration', `容器 ${node} 结束时 ${key} 这一轮没有结束`);
      }
    }
  }

  /** 容器里的节点，它的事件要夹在这一轮的开始和结束之间 */
  function checkIteration(node: string, type: string, report: Report): void {
    const at = containerOf(node);
    if (at === undefined) return;
    const key = `${at.container}[${at.index}]`;
    const state = iterations.get(key);
    if (state === 'open') return;
    report(
      'iteration',
      `${key} 这一轮${state === undefined ? '没有开始' : '已经结束'}，不该有节点 ${node} 的 ${type}`,
    );
  }
}
