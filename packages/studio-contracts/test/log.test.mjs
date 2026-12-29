import assert from 'node:assert/strict';
import test from 'node:test';
import { checkLog, validateRunEvent } from '../src/index.ts';

const HASH = `sha256:${'0'.repeat(64)}`;
const AT = '2026-01-05T08:00:00.000Z';

const started = [
  'run.started',
  {
    kind: 'workflow',
    event_schema: 1,
    definition: { name: 'demo', hash: HASH },
    locked: [],
    inputs: {},
    depth: 0,
  },
];
const scheduled = (node, attempt = 1, extra = { kind: 'builtin/read_claim' }) => [
  'node.scheduled',
  {
    node,
    attempt,
    node_type: extra.kind ? 'core/tool' : 'core/foreach',
    idempotency_key: `run_t:${node}`,
    ...extra,
  },
];
const container = (node) => scheduled(node, 1, { item_count: 1 });
const nodeStarted = (node, attempt = 1, generation = 1) => [
  'node.started',
  { node, attempt, generation, executor: 'exe_1', task_id: 'task_1' },
];
const completed = (node, attempt = 1, extra = {}) => [
  'node.completed',
  { node, attempt, port: 'ok', output: {}, ...extra },
];
const failed = (node, attempt = 1, retry = false) => [
  'node.failed',
  {
    node,
    attempt,
    error: { code: 'x', message: '坏了', retryable: retry },
    will_retry: retry,
    ...(retry ? { retry_at: AT } : {}),
  },
];
const cancelled = (node, attempt = 1) => [
  'node.cancelled',
  { node, attempt, reason: 'run_failed' },
];
const skipped = (node) => ['node.skipped', { node, reason: 'no_inbound_taken' }];
const timerSet = (timer_id, node, purpose = 'timeout') => [
  'timer.set',
  { timer_id, node, purpose, fire_at: AT },
];
const fired = (timer_id) => ['timer.fired', { timer_id }];
const timerCancelled = (timer_id) => ['timer.cancelled', { timer_id }];
const open = (node, index) => ['iteration.started', { node, index }];
const close = (node, index, status = 'ok') => ['iteration.completed', { node, index, status }];
const runCompleted = ['run.completed', { outputs: {} }];
const lease = (node, attempt = 1, generation = 1) => [
  'node.lease_expired',
  { node, attempt, generation },
];
const human = (node) => scheduled(node, 1, {});
const asked = (node) => [
  'human.requested',
  {
    node,
    decisions: [
      { id: 'approve', label: '同意' },
      { id: 'reject', label: '退回' },
    ],
  },
];
const decided = (node, decision) => ['human.resolved', { node, decision, by: 'user:demo' }];
const agentStarted = [
  'run.started',
  {
    kind: 'agent',
    event_schema: 1,
    agent: { name: 'helper', version: 1, hash: HASH },
    locked: [],
    depth: 0,
  },
];
/** 子运行的开始：parent 和 ancestry 里给什么写什么 */
const child = (begin, parent, ...kinds) => [
  begin[0],
  {
    ...begin[1],
    depth: 1,
    ...(parent ? { parent: { run_id: 'run_up', ...parent } } : {}),
    ...(kinds.length > 0 ? { ancestry: kinds.map((kind) => ({ kind, name: `the-${kind}` })) } : {}),
  },
];
const said = ['message.completed', { message_id: 'msg_1', content: '好' }];
const runFailed = ['run.failed', { error: { code: 'node_failed', message: '坏了' } }];

const log = (...entries) =>
  entries.map(([type, data], index) => ({ seq: index + 1, run_id: 'run_t', type, at: AT, data }));

/** 每条事件单看都合规，只有 checkLog 判得出 */
function rules(events) {
  for (const event of events) assert.deepEqual(validateRunEvent(event), [], event.type);
  return checkLog(events).map(({ rule }) => rule);
}

/** 局部运行：沿用 nodes 的结果 */
const partial = (...nodes) => [
  'run.started',
  { ...started[1], derived_from: { run_id: 'run_old', pinned: nodes } },
];
const pinned = (node, attempt = 1) => completed(node, attempt, { pinned: true });

const VALID = {
  重试一次后成功: [
    started,
    scheduled('a'),
    nodeStarted('a'),
    timerSet('tmr_1', 'a'),
    failed('a', 1, true),
    timerCancelled('tmr_1'),
    timerSet('tmr_2', 'a', 'retry'),
    fired('tmr_2'),
    scheduled('a', 2),
    nodeStarted('a', 2, 2),
    completed('a', 2),
    runCompleted,
  ],
  等重试时被取消: [
    started,
    scheduled('a'),
    failed('a', 1, true),
    ['run.cancel_requested', { by: 'user:demo' }],
    cancelled('a'),
    ['run.cancelled', {}],
  ],
  租约过期后重领: [
    started,
    scheduled('a'),
    nodeStarted('a'),
    ['node.lease_expired', { node: 'a', attempt: 1, generation: 1 }],
    nodeStarted('a', 1, 2),
    completed('a'),
    runCompleted,
  ],
  不送开始直接交回结果: [started, scheduled('a'), completed('a'), skipped('b'), runCompleted],
  '沿用旧结果的节点没有派发过，被跳过的照写跳过': [
    partial('a', 'c'),
    pinned('a'),
    skipped('c'),
    scheduled('b'),
    completed('b'),
    runCompleted,
  ],
  上级是工作流运行: [child(started, { node: 'a[0]/b' }, 'agent', 'workflow'), runCompleted],
  上级是智能体运行: [child(started, {}, 'workflow', 'agent'), runCompleted],
  'ancestry 是空数组，和不写一样': [[started[0], { ...started[1], ancestry: [] }], runCompleted],
  智能体运行的上级是工作流运行: [
    child(agentStarted, { node: 'a' }, 'workflow'),
    ['run.completed', { output: '好' }],
  ],
  智能体运行的上级是智能体运行: [
    child(agentStarted, {}, 'agent'),
    ['run.completed', { output: '好' }],
  ],
  人决定之后走对应的出口: [
    started,
    human('h'),
    asked('h'),
    decided('h', 'reject'),
    completed('h'),
    runCompleted,
  ],
  重试时代数接着往上数: [
    started,
    scheduled('a'),
    nodeStarted('a', 1, 3),
    failed('a', 1, true),
    scheduled('a', 2),
    nodeStarted('a', 2, 4),
    completed('a', 2),
    runCompleted,
  ],
  '最外层的节点失败了，走 error 出口，运行可以完成': [
    started,
    scheduled('a'),
    ['node.failed', { ...failed('a')[1], port: 'error' }],
    runCompleted,
  ],
  '一轮里的节点失败了，运行可以完成': [
    started,
    container('a'),
    open('a', 0),
    scheduled('a[0]/t'),
    failed('a[0]/t'),
    close('a', 0, 'dropped'),
    completed('a'),
    runCompleted,
  ],
  轮的下标不从零起也不报: [
    started,
    container('a'),
    open('a', 2),
    close('a', 2),
    completed('a'),
    runCompleted,
  ],
  智能体运行里消息和工具的先后不查: [
    agentStarted,
    ['tool.completed', { call_id: 'call_1', result: null }],
    said,
    ['run.completed', { output: '好' }],
  ],
  嵌套的容器: [
    started,
    container('o'),
    open('o', 0),
    container('o[0]/i'),
    open('o[0]/i', 0),
    scheduled('o[0]/i[0]/t'),
    completed('o[0]/i[0]/t'),
    close('o[0]/i', 0),
    completed('o[0]/i'),
    close('o', 0),
    completed('o'),
    runCompleted,
  ],
};

for (const [name, entries] of Object.entries(VALID)) {
  test(`合规：${name}`, () => assert.deepEqual(rules(log(...entries)), []));
}

const INVALID = {
  不是局部运行却有沿用的节点: [[started, pinned('a'), runCompleted], ['node_order']],
  '沿用的节点不在 derived_from.pinned 里': [
    [partial('b'), pinned('a'), runCompleted],
    ['node_order'],
  ],
  '沿用的节点 attempt 不是 1': [[partial('a'), pinned('a', 2), runCompleted], ['node_order']],
  沿用的节点派发过: [[partial('a'), scheduled('a'), pinned('a'), runCompleted], ['node_order']],
  沿用两次: [[partial('a'), pinned('a'), pinned('a'), runCompleted], ['node_order']],
  沿用之后又派发: [[partial('a'), pinned('a'), scheduled('a'), runCompleted], ['node_order']],
  '沿用却没有写 pinned': [[partial('a'), completed('a'), runCompleted], ['node_order']],
  重试的定时器设在执行着的节点上: [
    [
      started,
      scheduled('a'),
      timerSet('tmr_1', 'a', 'retry'),
      timerCancelled('tmr_1'),
      completed('a'),
      runCompleted,
    ],
    ['node_order'],
  ],
  重试的定时器设在没派发过的节点上: [
    [started, timerSet('tmr_1', 'a', 'retry'), fired('tmr_1'), runCompleted],
    ['node_order'],
  ],
  超时的定时器设在等重试的节点上: [
    [
      started,
      scheduled('a'),
      failed('a', 1, true),
      timerSet('tmr_1', 'a'),
      timerCancelled('tmr_1'),
      cancelled('a'),
      runFailed,
    ],
    ['node_order'],
  ],
  定时器设在已经结束的节点上: [
    [
      started,
      scheduled('a'),
      completed('a'),
      timerSet('tmr_1', 'a'),
      timerCancelled('tmr_1'),
      runCompleted,
    ],
    ['node_order'],
  ],
  没有终态事件: [[started, scheduled('a')], ['run_terminal']],
  终态之后还有事件: [[started, runCompleted, skipped('a')], ['run_terminal']],
  两个终态事件: [[started, runCompleted, runFailed], ['run_terminal']],
  第一条不是运行开始: [[skipped('a'), runCompleted], ['run_started']],
  运行开始出现两次: [[started, started, runCompleted], ['run_started']],
  终态时还有在途的节点: [[started, scheduled('a'), runCompleted], ['unfinished']],
  终态时等重试的节点没有取消: [
    [started, scheduled('a'), failed('a', 1, true), runFailed],
    ['unfinished'],
  ],
  终态时定时器没了结: [
    [started, scheduled('a'), timerSet('tmr_1', 'a'), completed('a'), runCompleted],
    ['unfinished'],
  ],
  等重试的节点又写了开始: [
    [started, scheduled('a'), failed('a', 1, true), nodeStarted('a'), cancelled('a'), runFailed],
    ['node_order'],
  ],
  '重试时 attempt 没有加一': [
    [
      started,
      scheduled('a'),
      failed('a', 1, true),
      scheduled('a', 1),
      completed('a'),
      runCompleted,
    ],
    ['node_order'],
  ],
  '第一次派发的 attempt 不是 1': [
    [started, scheduled('a', 2), completed('a', 2), runCompleted],
    ['node_order'],
  ],
  '完成事件的 attempt 对不上': [
    [started, scheduled('a'), completed('a', 2), runCompleted],
    ['node_order'],
  ],
  '取消事件的 attempt 不是失败的那一次': [
    [started, scheduled('a'), failed('a', 1, true), cancelled('a', 2), runFailed],
    ['node_order'],
  ],
  没派发就完成: [[started, completed('a'), runCompleted], ['node_order']],
  在途时又派发一次: [
    [started, scheduled('a'), scheduled('a', 2), completed('a'), runCompleted],
    ['node_order'],
  ],
  完成之后又派发: [
    [started, scheduled('a'), completed('a'), scheduled('a', 2), runCompleted],
    ['node_order'],
  ],
  完成两次: [
    [started, scheduled('a'), completed('a'), completed('a'), runCompleted],
    ['node_order'],
  ],
  跳过之后又派发: [[started, skipped('a'), scheduled('a'), runCompleted], ['node_order']],
  派发之后又跳过: [
    [started, scheduled('a'), skipped('a'), completed('a'), runCompleted],
    ['node_order'],
  ],
  引擎自己展开的节点写了开始: [
    [started, container('a'), nodeStarted('a'), completed('a'), runCompleted],
    ['node_started_without_kind'],
  ],
  子运行挂在不在途的节点上: [
    [
      started,
      ['node.child_started', { node: 'a', child_run_id: 'run_c', kind: 'workflow' }],
      runCompleted,
    ],
    ['node_order'],
  ],
  容器结束时还有没结束的轮: [
    [started, container('a'), open('a', 0), completed('a'), close('a', 0), runCompleted],
    ['iteration', 'node_order'],
  ],
  终态时还有没结束的轮: [
    [started, container('a'), open('a', 0), runCompleted],
    ['unfinished', 'unfinished'],
  ],
  同一轮开两次: [
    [
      started,
      container('a'),
      open('a', 0),
      open('a', 0),
      close('a', 0),
      completed('a'),
      runCompleted,
    ],
    ['iteration'],
  ],
  没开始就结束的轮: [
    [started, container('a'), close('a', 0), completed('a'), runCompleted],
    ['iteration'],
  ],
  一轮结束时里面还有在途的节点: [
    [
      started,
      container('a'),
      open('a', 0),
      scheduled('a[0]/t'),
      close('a', 0),
      completed('a'),
      runCompleted,
    ],
    ['iteration', 'unfinished'],
  ],
  轮开始之前就有里面的节点: [
    [
      started,
      container('a'),
      skipped('a[0]/t'),
      open('a', 0),
      close('a', 0),
      completed('a'),
      runCompleted,
    ],
    ['iteration'],
  ],
  轮结束之后还有里面的节点: [
    [
      started,
      container('a'),
      open('a', 0),
      close('a', 0),
      skipped('a[0]/t'),
      completed('a'),
      runCompleted,
    ],
    ['iteration'],
  ],
  轮开在不在途的容器上: [
    [started, open('a', 0), close('a', 0), runCompleted],
    ['node_order', 'node_order'],
  ],
  已经到时的定时器又取消: [
    [
      started,
      scheduled('a'),
      timerSet('tmr_1', 'a'),
      fired('tmr_1'),
      failed('a'),
      timerCancelled('tmr_1'),
      runFailed,
    ],
    ['timer'],
  ],
  没设过的定时器到时: [[started, fired('tmr_1'), runCompleted], ['timer']],
  同一个编号设两次: [
    [
      started,
      scheduled('a'),
      timerSet('tmr_1', 'a'),
      timerSet('tmr_1', 'a'),
      timerCancelled('tmr_1'),
      completed('a'),
      runCompleted,
    ],
    ['timer'],
  ],
  上级是工作流运行却没有写节点: [
    [child(started, {}, 'agent', 'workflow'), runCompleted],
    ['parent'],
  ],
  上级是智能体运行却写了节点: [
    [child(started, { node: 'a' }, 'workflow', 'agent'), runCompleted],
    ['parent'],
  ],
  智能体运行的上级写得不对: [[child(agentStarted, {}, 'workflow'), runFailed], ['parent']],
  '有 parent，ancestry 是空数组': [
    [[started[0], { ...child(started, {})[1], ancestry: [] }], runCompleted],
    ['parent'],
  ],
  '有 parent 没有 ancestry': [[child(started, { node: 'a' }), runCompleted], ['parent']],
  '有 ancestry 没有 parent': [[child(started, null, 'workflow'), runCompleted], ['parent']],
  没有过期就重领: [
    [
      started,
      scheduled('a'),
      nodeStarted('a'),
      nodeStarted('a', 1, 2),
      completed('a'),
      runCompleted,
    ],
    ['lease'],
  ],
  过期之后又过期一次: [
    [
      started,
      scheduled('a'),
      nodeStarted('a'),
      lease('a'),
      lease('a'),
      completed('a'),
      runCompleted,
    ],
    ['lease'],
  ],
  重试之后上一次的租约过期: [
    [
      started,
      scheduled('a'),
      nodeStarted('a'),
      failed('a', 1, true),
      scheduled('a', 2),
      lease('a', 2),
      completed('a', 2),
      runCompleted,
    ],
    ['lease'],
  ],
  没领走就过期: [[started, scheduled('a'), lease('a'), completed('a'), runCompleted], ['lease']],
  过期的代数不是领走时的: [
    [started, scheduled('a'), nodeStarted('a'), lease('a', 1, 2), completed('a'), runCompleted],
    ['lease'],
  ],
  重领时代数没有变大: [
    [
      started,
      scheduled('a'),
      nodeStarted('a'),
      lease('a'),
      nodeStarted('a'),
      completed('a'),
      runCompleted,
    ],
    ['lease'],
  ],
  重试时代数从头数: [
    [
      started,
      scheduled('a'),
      nodeStarted('a', 1, 2),
      failed('a', 1, true),
      scheduled('a', 2),
      nodeStarted('a', 2, 1),
      completed('a', 2),
      runCompleted,
    ],
    ['lease'],
  ],
  请求两次决定: [
    [started, human('h'), asked('h'), asked('h'), completed('h'), runCompleted],
    ['human'],
  ],
  没有请求就决定: [
    [started, human('h'), decided('h', 'approve'), completed('h'), runCompleted],
    ['human'],
  ],
  决定不在选项里: [
    [started, human('h'), asked('h'), decided('h', 'later'), completed('h'), runCompleted],
    ['human'],
  ],
  决定两次: [
    [
      started,
      human('h'),
      asked('h'),
      decided('h', 'approve'),
      decided('h', 'reject'),
      completed('h'),
      runCompleted,
    ],
    ['human'],
  ],
  节点结束之后才决定: [
    [started, human('h'), asked('h'), completed('h'), decided('h', 'approve'), runCompleted],
    ['node_order'],
  ],
  重试的时间早于失败的时间: [
    [
      started,
      scheduled('a'),
      ['node.failed', { ...failed('a', 1, true)[1], retry_at: '2026-01-05T07:59:59.999Z' }],
      cancelled('a'),
      runFailed,
    ],
    ['retry_time'],
  ],
  最外层的节点失败了运行却完成: [
    [started, scheduled('a'), failed('a'), runCompleted],
    ['run_outcome'],
  ],
  工作流运行里有智能体运行的事件: [
    [
      started,
      said,
      ['skill.loaded', { name: 'travel-policy', version: 1, layer: 2, chars: 1, by: 'model' }],
      runCompleted,
    ],
    ['run_kind', 'run_kind'],
  ],
  智能体运行里有工作流运行的事件: [
    [agentStarted, scheduled('a'), timerSet('tmr_1', 'a'), runFailed],
    ['run_kind', 'run_kind'],
  ],
};

for (const [name, [entries, expected]] of Object.entries(INVALID)) {
  test(`不合规：${name}`, () => assert.deepEqual(rules(log(...entries)), expected));
}

test('序号不连续、时间倒退', () => {
  const skippedSeq = log(started, runCompleted).map((e, i) => ({ ...e, seq: i * 2 + 1 }));
  assert.deepEqual(rules(skippedSeq), ['seq']);
  const fromTwo = log(started, runCompleted).map((e) => ({ ...e, seq: e.seq + 1 }));
  assert.deepEqual(rules(fromTwo), ['seq']);
  const [first, last] = log(started, runCompleted);
  assert.deepEqual(rules([first, { ...last, at: '2026-01-05T07:59:59.999Z' }]), ['time']);
});

test('中途换了 run_id', () => {
  const events = log(started, skipped('a'), skipped('b'), runCompleted);
  events[1].run_id = 'run_other';
  assert.deepEqual(
    checkLog(events).map(({ rule, seq }) => [rule, seq]),
    [['run_id', 2]],
  );
});

test('空日志不合规，问题没有序号', () => {
  assert.deepEqual(checkLog([]), [{ rule: 'run_started', message: '日志是空的' }]);
});

test('不认识的事件类型只参与序号和时间', () => {
  const events = log(started, ['node.progress', { node: 'zzz' }], runCompleted);
  assert.deepEqual(checkLog(events), []);
});
