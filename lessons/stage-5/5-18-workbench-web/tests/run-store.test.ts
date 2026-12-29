import { afterEach, beforeEach, vi } from 'vitest';
import type { AskResult } from '../solution/src/contracts';
import {
  attempt,
  check,
  forbidStorage,
  inspect,
  knowledge,
  loadRuns,
  lodging,
  MAX_RUNS,
  project,
  RunEngine,
  saveRuns,
  test,
  type Engine,
} from './support';

const account = 'lin@example.com';
const pending = () => new Promise<AskResult>(() => {});
const save = (engine: Engine, id = lodging.id) => saveRuns(account, id, engine.getRuns(id));
/** 相当于重新打开页面：新的 engine，只有存下来的东西 */
function reopen(id = lodging.id) {
  const engine = new RunEngine(knowledge());
  engine.restore(id, loadRuns(account, id));
  engine.interrupt(id);
  return engine;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('重新打开页面后记录还在，能接着确认，没等到答复的标成中断', async () => {
  const first = new RunEngine(knowledge());
  await first.start(lodging, lodging.question);
  const waiting = inspect(first);
  save(first);
  check(loadRuns(account, 'train').length, 0, '读另一个会话的记录');
  check(loadRuns('zhao@example.com', lodging.id).length, 0, '换一个账号读记录');

  const second = reopen();
  check(inspect(second).view.status, 'waiting_approval', '重新打开还没确认的核对');
  const callId = inspect(second).view.approval?.callId ?? '';
  const report = { title: '财务通知', body: '650 元' };
  second.decide(lodging.id, waiting.run.id, callId, 'approve', report);
  second.restore(lodging.id, [waiting.run]);
  check(inspect(second).view.report, report, '批准以后又收到批准前的记录');
  save(second);

  // 前一个标签页还停在等待确认
  save(first);
  first.restore(lodging.id, loadRuns(account, lodging.id));
  check(inspect(first).view.report, report, '在另一个标签页批准以后，回到前一个标签页');

  const slow = new RunEngine(knowledge({ ask: pending }));
  void slow.start(lodging, '第二次核对');
  const running = inspect(slow).run;
  save(slow);
  check(
    loadRuns(account, lodging.id).map(({ question }) => question),
    [lodging.question, '第二次核对'],
    '只有一次核对的标签页保存以后，读全部记录',
  );
  const reopened = reopen();
  check(
    reopened.getRuns(lodging.id).map((run) => inspectStatus(reopened, run.id)),
    ['completed', 'failed'],
    '答复回来之前刷新页面',
  );
  const { issue } = inspect(reopened).view;
  check(issue.includes('中断') ? '写明了中断' : issue, '写明了中断', '查看这次失败的提示');
  await reopened.start(lodging, lodging.question);
  check(inspect(reopened).view.status, 'waiting_approval', '中断以后重新提问');

  sessionStorage.clear();
  check(
    loadRuns(account, lodging.id).some(({ id }) => id === running.id),
    false,
    '别的标签页读到这个标签页还在等答复的核对',
  );
  slow.restore(lodging.id, [
    {
      ...running,
      entries: reopened.getRun(lodging.id, running.id)?.entries ?? [],
    },
  ]);
  check(inspectStatus(slow, running.id), 'running', '这个标签页还在等答复时，收到别处写的中断记录');
});

test('存不下、存坏了、存的是新版格式，都不影响核对', async () => {
  const engine = new RunEngine(knowledge());
  await engine.start(lodging, lodging.question);
  check(save(engine), true, '正常保存');
  const key = Object.keys(localStorage)[0] ?? '';
  type Stored = {
    id: string;
    question: unknown;
    entries: { event: { type: string; at: string; data: unknown }; refusal?: unknown }[];
  };
  const saved = JSON.parse(localStorage.getItem(key) ?? '{}') as {
    format: number;
    runs: [Stored];
  };
  const [good] = saved.runs;
  /** 照着好的那条再做一条，编号换掉，不然会被当成同一次核对 */
  const another = (id: string, from = good) =>
    JSON.parse(JSON.stringify(from).replaceAll(from.id, id)) as Stored;
  const reload = (...bad: (Stored | null)[]) => {
    localStorage.setItem(key, JSON.stringify({ ...saved, runs: [...bad, good] }));
    return attempt(() => loadRuns(account, lodging.id).map(({ id }) => id));
  };

  localStorage.setItem(key, '{"format":1,"runs":[');
  check(loadRuns(account, lodging.id), [], '读写了一半的记录');
  const broken = another('run_bad_data');
  broken.entries[1]!.event.data = null;
  check(reload(broken, null), [good.id], '三条记录里坏了两条，看读出来的编号');

  // 下面这些，投影都不会抛错，页面用到坏的那一处时才抛错
  const second = new RunEngine(knowledge());
  await second.start(lodging, lodging.question);
  const { run, view } = inspect(second);
  const report = { title: '财务通知', body: '650 元' };
  second.decide(lodging.id, run.id, view.approval?.callId ?? '', 'approve', report);
  const { id, question, entries } = inspect(second).run;
  const approved = JSON.parse(JSON.stringify({ id, question, entries })) as Stored;
  const words = { text: '650 元' };
  const args = { title: words, content: '650 元' };
  /** 改这几种事件的 data */
  const change = (record: Stored, types: string[], data: object) => {
    for (const { event } of record.entries) {
      if (types.includes(event.type)) Object.assign(event.data as object, data);
    }
    return record;
  };
  const draft = ['tool.requested', 'tool.approval_required'];
  const badTime = another('run_bad_time');
  badTime.entries[1]!.event.at = '昨天';
  const badRefusal = another('run_bad_refusal');
  badRefusal.entries[1]!.refusal = words;
  const cases: [string, Stored][] = [
    ['第二条事件，at 不是时间', badTime],
    ['问题是对象，不是文字', { ...another('run_bad_question'), question: words }],
    [
      '答复是对象，不是文字',
      change(another('run_bad_answer'), ['message.completed'], { content: words }),
    ],
    ['拒答原因是对象，不是文字', badRefusal],
    [
      '报告标题是对象，不是文字',
      change(another('run_bad_report', approved), ['tool.approval_resolved'], { arguments: args }),
    ],
    [
      '报告是好的，批准前的初稿标题是对象（回放到等人工确认那一步才显示）',
      change(another('run_bad_draft', approved), draft, { arguments: args }),
    ],
    ['编号里有半个 emoji', change(another('run_\ud83e'), draft, { call_id: 'call_bad_run' })],
    ['调用编号里有半个 emoji', change(another('run_bad_call'), draft, { call_id: 'call_\ud83e' })],
  ];
  for (const [name, bad] of cases) {
    check(reload(bad), [good.id], `有一条记录的${name}，看读出来的编号`);
  }

  const newer = JSON.stringify({ format: saved.format + 1, runs: { anything: true } });
  localStorage.setItem(key, newer);
  check(loadRuns(account, lodging.id), [], '读新版应用存的记录');
  check(save(engine), false, '往新版应用的记录上保存');
  check(localStorage.getItem(key), newer, '保存以后看新版应用的记录');

  localStorage.clear();
  const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('写满了', 'QuotaExceededError');
  });
  check(save(engine), false, '浏览器的存储写满了');
  check(inspect(engine).view.status, 'waiting_approval', '没存下以后继续核对');
  quota.mockRestore();
  forbidStorage();
  check(
    attempt(() => loadRuns(account, lodging.id)),
    [],
    '浏览器完全禁止存储，取 localStorage 就会抛错，这时读记录',
  );
  check(
    attempt(() => save(engine)),
    false,
    '浏览器完全禁止存储，这时保存',
  );
  vi.restoreAllMocks();

  vi.useFakeTimers({ toFake: ['Date'] });
  const busy = new RunEngine(knowledge({ ask: () => Promise.reject(new Error('断网')) }));
  for (let index = 1; index <= MAX_RUNS + 2; index++) {
    vi.setSystemTime(Date.UTC(2026, 0, 1) + index * 1000);
    await busy.start(lodging, `第 ${index} 次`);
  }
  save(busy);
  const kept = loadRuns(account, lodging.id).map(({ question }) => question);
  check(
    [kept.length, kept[0], kept.at(-1)],
    [MAX_RUNS, '第 3 次', `第 ${MAX_RUNS + 2} 次`],
    '核对次数超过上限',
  );
});

function inspectStatus(engine: Engine, runId: string) {
  const run = engine.getRun(lodging.id, runId);
  return run && project(run.id, run.entries).status;
}
