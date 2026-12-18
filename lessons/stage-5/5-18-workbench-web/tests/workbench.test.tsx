import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test as verify, vi } from 'vitest';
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

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;
const { createHttpKnowledge, KnowledgeError, verifiedExcerpt } = (await import(
  join(target, 'src', 'knowledge.ts')
)) as typeof KnowledgeModule;
const { project } = (await import(join(target, 'src', 'projection.ts'))) as typeof ProjectionModule;
const { RunEngine, emptySource } = (await import(
  join(target, 'src', 'run-engine.ts')
)) as typeof EngineModule;

const lodging = {
  id: 'lodging',
  title: '差旅制度核对',
  question: '过夜能报多少？',
  kbId: 'travel',
};
const train = { id: 'train', title: '高铁席别核对', question: '高铁报多少？', kbId: 'train' };
const document = {
  doc_id: 'expense-policy',
  title: '差旅制度',
  version: 2,
  markdown: '🧳\n每晚 650 元\n',
};
const citation: Citation = {
  kbId: 'travel',
  doc_id: document.doc_id,
  title: document.title,
  version: 2,
  start: 2,
  end: 10,
  quote: '每晚 650 元',
};
const answer: AskResult = {
  status: 'answered',
  answer: '住宿标准为 650 元。',
  citations: [citation],
};

function knowledge(overrides: Partial<Knowledge> = {}): Knowledge {
  return {
    ask: () => Promise.resolve(answer),
    document: () => Promise.resolve(document),
    ...overrides,
  };
}

function inspect(engine: EngineModule.RunEngine, sessionId = lodging.id) {
  const run = engine.getRun(sessionId);
  if (!run) {
    throw new Error(
      '发生了什么：读取会话的任务。\n期望：启动后会话内存在任务。\n实际：没有任务，请检查 start。',
    );
  }
  return { run, view: project(run.id, run.entries) };
}

function check(actual: unknown, expected: unknown, action: string) {
  expect(
    actual,
    `发生了什么：${action}。\n期望：${JSON.stringify(expected)}。\n实际：${JSON.stringify(actual)}。`,
  ).toEqual(expected);
}

function test(name: string, work: () => void | Promise<void>) {
  verify(name, async () => {
    try {
      await work();
    } catch (error) {
      if (error instanceof Error && error.message.includes('发生了什么：')) throw error;
      throw new Error(
        `发生了什么：执行「${name}」。\n期望：操作能到达用例检查的业务结果。\n实际：${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  });
}

function entry(
  seq: number,
  content: Pick<AgentEvent, 'type' | 'data'>,
  run_id = 'run_a',
): LogEntry {
  return { event: { run_id, seq, at: '2026-01-01T00:00:00Z', ...content } as AgentEvent };
}

const started = entry(1, { type: 'run.started', data: {} });
const answered: LogEntry = {
  ...entry(2, {
    type: 'message.completed',
    data: { message_id: 'msg_a', content: answer.answer },
  }),
  evidence: [citation],
};
const requested = entry(3, {
  type: 'tool.requested',
  data: { call_id: 'call_a', name: 'save_note', arguments: { title: '草案', content: '原报告' } },
});
const waiting = entry(4, { type: 'tool.approval_required', data: requested.event.data });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('提问与回读走 4.20 的知识库和指定文档版本', async () => {
  // 服务的引用不含知识库，前端从提问上下文补上。
  const wireCitation = {
    doc_id: citation.doc_id,
    version: citation.version,
    title: citation.title,
    start: citation.start,
    end: citation.end,
    quote: citation.quote,
  };
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ status: 'answered', answer: answer.answer, citations: [wireCitation] }),
    )
    .mockResolvedValueOnce(Response.json(document))
    .mockResolvedValueOnce(Response.json({ status: 'refused', reason: 'no_evidence' }))
    .mockResolvedValueOnce(Response.json(document));
  const gateway = createHttpKnowledge(send);
  const signal = new AbortController().signal;
  const result = await gateway.ask('travel', lodging.question, signal);
  check(result, answer, '解析答复并保留提交时的知识库');
  if (result.status !== 'answered') return;
  await gateway.document(result.citations[0]!, signal);
  await gateway.ask('travel/华南', lodging.question, signal);
  await gateway.document({ ...citation, kbId: 'travel/华南' }, signal);
  check(
    send.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET', init?.body ?? null]),
    [
      ['/v1/knowledge-bases/travel/ask', 'POST', JSON.stringify({ question: lodging.question })],
      ['/v1/knowledge-bases/travel/documents/expense-policy/2', 'GET', null],
      [
        '/v1/knowledge-bases/travel%2F%E5%8D%8E%E5%8D%97/ask',
        'POST',
        JSON.stringify({ question: lodging.question }),
      ],
      ['/v1/knowledge-bases/travel%2F%E5%8D%8E%E5%8D%97/documents/expense-policy/2', 'GET', null],
    ],
    '调用两个版本化的知识库路由',
  );
  check(
    new Headers(send.mock.calls[0]?.[1]?.headers).has('authorization'),
    false,
    '查看浏览器发出的代理请求',
  );
  for (const [, init] of send.mock.calls.filter(([, options]) => options?.method === 'POST')) {
    const mediaType = new Headers(init?.headers)
      .get('content-type')
      ?.split(';')[0]
      ?.trim()
      .toLowerCase();
    check(mediaType, 'application/json', '提问时声明 JSON 请求体的类型');
  }
});

test('区分业务拒答、HTTP 错误和破损响应', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ status: 'refused', reason: 'no_evidence', answer: null, citations: [] }),
    )
    .mockResolvedValueOnce(Response.json({ error: 'not_found' }, { status: 404 }))
    .mockResolvedValueOnce(
      Response.json({
        status: 'answered',
        answer: '返回了坏引用',
        citations: [{ doc_id: 'expense-policy' }],
      }),
    );
  const gateway = createHttpKnowledge(send);
  const signal = new AbortController().signal;
  check(
    await gateway.ask('travel', '审批金额', signal),
    { status: 'refused', reason: 'no_evidence' },
    '读取可解释的拒答',
  );
  await expect(
    gateway.document(citation, signal),
    '发生了什么：回读不存在的版本。\n期望：HTTP 404 的请求错误。\n实际：检查下方返回。',
  ).rejects.toMatchObject({ code: 'http_404' });
  await expect(
    gateway.ask('travel', '住宿标准', signal),
    '发生了什么：读取不完整的引用。\n期望：响应格式错误。\n实际：检查下方返回。',
  ).rejects.toMatchObject({ code: 'invalid_response' });
});

test('调用者可以取消请求并能区分实际超时', async () => {
  vi.useFakeTimers();
  const send = vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener(
          'abort',
          () => reject(new DOMException('模拟请求已取消', 'AbortError')),
          { once: true },
        );
      }),
  );
  const signal = new AbortController();
  const gateway = createHttpKnowledge(send, 60);
  const cancelled = gateway
    .ask('travel', '住宿标准', signal.signal)
    .catch((error: unknown) => error);
  signal.abort();
  check(((await cancelled) as Error).name, 'AbortError', '收到用户主动取消');
  const expired = gateway
    .document(citation, new AbortController().signal)
    .catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(70);
  check(((await expired) as KnowledgeModule.KnowledgeError).code, 'timeout', '上游没有响应');
});

test('按码点核验摘录并拒绝错版与错位', () => {
  check(verifiedExcerpt(citation, document), citation.quote, '截取 emoji 之后的原文');
  for (const [ref, doc] of [
    [citation, { ...document, version: 3 }],
    [citation, { ...document, doc_id: 'train-policy' }],
    [{ ...citation, end: citation.end + 1 }, document],
    [{ ...citation, quote: '每晚 710 元' }, document],
  ] as const) {
    expect(
      () => verifiedExcerpt(ref, doc),
      '发生了什么：服务返回错文档、错版或摘录偏移。\n期望：不能显示为已核验。\n实际：检查核验函数是否报告错误。',
    ).toThrowError();
  }
});

test('时间线只消费同一任务的连续序号并丢弃重复事件', () => {
  const other = entry(
    2,
    { type: 'run.failed', data: { error: { code: 'internal_error', message: '其他任务' } } },
    'run_b',
  );
  const view = project('run_a', [waiting, answered, other, started, answered, requested]);
  check(
    [view.status, view.answer, view.approval?.callId],
    ['waiting_approval', answer.answer, 'call_a'],
    '合并乱序、重发及串入其他任务的事件',
  );
  check(project('run_a', [started, waiting]).approval, null, '时间线中间缺两个序号');
});

test('回放只显示截止步骤已有的答案、引用和审批', () => {
  const log = [started, answered, requested, waiting];
  const views = [0, 1, 2, 4].map((seq) => project('run_a', log, seq));
  check(
    views.map((view) => [view.status, view.citations.length, !!view.approval]),
    [
      ['idle', 0, false],
      ['running', 0, false],
      ['running', 1, false],
      ['waiting_approval', 1, true],
    ],
    '将回放滑杆移到不同事件之后',
  );
  const refusal = '当前制度没有足够证据。';
  const refusedMessage = {
    ...entry(2, { type: 'message.completed', data: { message_id: 'msg_a', content: refusal } }),
    refusal,
  };
  const refusedRun = entry(3, { type: 'run.completed', data: { output: refusal } });
  const refusedView = project('run_a', [started, refusedMessage, refusedRun]);
  check(
    [refusedView.answer, refusedView.issue, refusedView.nodes.map(({ state }) => state)],
    ['', refusal, ['done', 'skipped', 'skipped']],
    '从拒答消息投影提示，完成后跳过审核和生成',
  );
});

test('终态以后忽略晚到的执行结果', () => {
  const stopped = entry(2, { type: 'run.cancelled', data: {} });
  const late = entry(3, {
    type: 'message.completed',
    data: { message_id: 'msg_a', content: '晚到回答' },
  });
  const view = project('run_a', [started, stopped, late]);
  check([view.status, view.answer, view.approval], ['cancelled', '', null], '停止后投影晚到的回复');
  const afterAnswer = project('run_a', [
    started,
    answered,
    entry(3, { type: 'run.cancelled', data: {} }),
  ]);
  check(afterAnswer.nodes[0]?.state, 'done', '停止任务时保留已完成的检索');

  const log = [started, answered, requested, waiting];
  const unrelated = entry(5, {
    type: 'tool.failed',
    data: { call_id: 'call_other', error: { code: 'tool_rejected', message: '其他调用被拒绝' } },
  });
  const stillWaiting = project('run_a', [...log, unrelated]);
  check(
    [stillWaiting.approval?.callId, stillWaiting.nodes[2]?.state, stillWaiting.issue],
    ['call_a', 'ready', ''],
    '等待审批时忽略其他调用的失败',
  );

  const approved = entry(5, {
    type: 'tool.approval_resolved',
    data: {
      call_id: 'call_a',
      decision: 'approve',
      arguments: { title: '草案', content: '原报告' },
    },
  });
  const failed = entry(6, {
    type: 'tool.failed',
    data: { call_id: 'call_a', error: { code: 'tool_error', message: '保存失败' } },
  });
  const afterFailure = project('run_a', [...log, approved, failed]);
  check(
    [afterFailure.status, afterFailure.nodes[2]?.state, afterFailure.issue, afterFailure.report],
    ['running', 'failed', '保存失败', null],
    '仅更新匹配失败的工具，不提前结束任务',
  );
});

test('同会话阻止重复启动，不同会话独立等待各自的响应', async () => {
  let release: (result: AskResult) => void = () => {};
  const ask = vi.fn<Knowledge['ask']>((kbId) =>
    kbId === 'travel'
      ? new Promise((resolve) => {
          release = resolve;
        })
      : Promise.resolve({
          ...answer,
          answer: '高铁只可报销二等座。',
          citations: [{ ...citation, kbId }],
        }),
  );
  const engine = new RunEngine(knowledge({ ask }));
  const first = engine.start(lodging, lodging.question);
  await engine.start(lodging, '双击');
  await engine.start(train, train.question);
  check(
    ask.mock.calls.map(([kbId]) => kbId),
    ['travel', 'train'],
    '并发发起两个会话和一个重复提问',
  );
  check(inspect(engine).view.status, 'running', '第二会话先返回时读取第一会话');
  release(answer);
  await first;
  check(inspect(engine).view.answer, answer.answer, '返回第一会话的回答');
  check(inspect(engine, train.id).view.answer, '高铁只可报销二等座。', '返回第二会话的回答');

  const request = vi.fn<Knowledge['ask']>().mockResolvedValue(answer);
  const lengthCheck = new RunEngine(knowledge({ ask: request }));
  const limit = '🧳'.repeat(240);
  await lengthCheck.start(lodging, ` ${limit}🧳 `);
  await lengthCheck.start(lodging, ` \n${limit}\t`);
  check(
    request.mock.calls.map(([, question]) => question),
    [limit],
    '按 240 码点限制去空白后的问题',
  );
});

test('取消任务后可重试，旧响应无法写入新任务', async () => {
  let release: (result: AskResult) => void = () => {};
  const ask = vi
    .fn<Knowledge['ask']>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValueOnce(answer);
  const engine = new RunEngine(knowledge({ ask }));
  const previous = engine.start(lodging, lodging.question);
  const old = inspect(engine).run;
  engine.stop(lodging.id, old.id);
  check(old.cancel.signal.aborted, true, '停止发出的知识库请求');
  await engine.start(lodging, '住宿上限');
  release({ ...answer, answer: '过期内容' });
  await previous;
  check(inspect(engine).view.answer, answer.answer, '忽略旧任务晚到的结果');
  check(
    old.entries.map(({ event }) => event.type),
    ['run.started', 'run.cancelled'],
    '保留旧任务的终态',
  );
});

test('拒答跳过报告，超时留下失败原因并能重新提问', async () => {
  const ask = vi
    .fn<Knowledge['ask']>()
    .mockResolvedValueOnce({ status: 'refused', reason: 'ambiguous' })
    .mockRejectedValueOnce(new KnowledgeError('timeout', '知识库响应超时，请重试。'))
    .mockResolvedValueOnce(answer);
  const engine = new RunEngine(knowledge({ ask }));
  await engine.start(lodging, '住宿和高铁规定');
  const { run: refusedRun, view: refused } = inspect(engine);
  check(
    [refused.status, refused.answer, refused.approval, refused.nodes[2]?.state],
    ['completed', '', null, 'skipped'],
    '拒答以后检查审批和报告',
  );
  const reply = refusedRun.entries.find(({ event }) => event.type === 'message.completed')?.event;
  check(
    reply?.type === 'message.completed' &&
      reply.data.content.trim().length > 0 &&
      refused.issue.trim().length > 0,
    true,
    '拒答仍写入非空的消息正文，并在界面给出原因',
  );
  await engine.start(lodging, lodging.question);
  const failed = inspect(engine).view;
  check([failed.status, failed.issue], ['failed', '知识库响应超时，请重试。'], '记录请求失败原因');
  await engine.start(lodging, lodging.question);
  check(inspect(engine).view.status, 'waiting_approval', '失败后重新尝试');
});

test('只展示最新一次原文读取，下个会话不会收到旧出处', async () => {
  const newerDocument = {
    ...document,
    version: 3,
    markdown: document.markdown.replace('650', '710'),
  };
  const newerCitation = { ...citation, version: 3, quote: '每晚 710 元' };
  let release: (result: typeof document) => void = () => {};
  let releaseNewer: (result: typeof document) => void = () => {};
  let releaseAfterLeaving: (result: typeof document) => void = () => {};
  const load = vi
    .fn<Knowledge['document']>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseNewer = resolve;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseAfterLeaving = resolve;
        }),
    )
    .mockResolvedValueOnce(document);
  const engine = new RunEngine(
    knowledge({
      ask: () => Promise.resolve({ ...answer, citations: [citation, newerCitation] }),
      document: load,
    }),
  );
  await engine.start(lodging, lodging.question);
  const { run, view } = inspect(engine);
  const source = view.citations[0]!;
  const stale = engine.readSource(lodging.id, run.id, source);
  const latest = engine.readSource(lodging.id, run.id, view.citations[1]!);
  check(load.mock.calls[0]?.[1].aborted, true, '同一会话改读另一条引用时取消旧读取');
  releaseNewer(newerDocument);
  await latest;
  release(document);
  await stale;
  check(engine.getSource(lodging.id).excerpt, newerCitation.quote, '旧请求晚到时保留最新引用');

  const leaving = engine.readSource(lodging.id, run.id, source);
  engine.clearSource(lodging.id);
  check(load.mock.calls[2]?.[1].aborted, true, '离开会话时取消原文请求');
  releaseAfterLeaving({ ...document, markdown: '迟到的损坏文档' });
  await leaving;
  check(engine.getSource(lodging.id), emptySource, '忽略离开会话后到达的出处');
  check(engine.getSource(train.id), emptySource, '切换后的会话原文面板为空');
  await engine.readSource(lodging.id, run.id, source);
  check(engine.getSource(lodging.id).excerpt, citation.quote, '回到原会话重新读取准确的引文');
});

test('批准保存修改后的参数并且只写一条工具结果', async () => {
  const engine = new RunEngine(knowledge());
  await engine.start(lodging, lodging.question);
  const { run, view } = inspect(engine);
  const id = view.approval?.callId ?? '';
  engine.decide(lodging.id, run.id, id, 'approve', { title: ' ', body: '空标题' });
  check(inspect(engine).view.status, 'waiting_approval', '批准使用空标题的报告');
  const edit = { title: '🧳'.repeat(100), body: '🧳'.repeat(2000) };
  for (const tooLong of [
    { ...edit, title: `${edit.title}🧳` },
    { ...edit, body: `${edit.body}🧳` },
  ]) {
    engine.decide(lodging.id, run.id, id, 'approve', tooLong);
    check(inspect(engine).view.status, 'waiting_approval', '拒绝超出码点上限的报告字段');
  }
  engine.decide(lodging.id, run.id, id, 'approve', {
    title: ` ${edit.title} `,
    body: ` ${edit.body} `,
  });
  engine.decide(lodging.id, run.id, id, 'approve', { title: '重复', body: '不应覆盖' });
  check(inspect(engine).view.report, edit, '批准后再次点击确认');
  check(
    run.entries.filter(({ event }) => event.type === 'tool.completed').length,
    1,
    '数同一调用的成功事件',
  );
});

test('拒绝与过期审批无法生成报告，也不影响下一次核对', async () => {
  const engine = new RunEngine(knowledge());
  await engine.start(lodging, lodging.question);
  const { run, view } = inspect(engine);
  const previous = view.approval?.callId ?? '';
  engine.decide(lodging.id, run.id, previous, 'reject', { title: '', body: '' });
  check(
    [inspect(engine).view.status, inspect(engine).view.report],
    ['completed', null],
    '拒绝无需有效草稿',
  );
  const resolved = run.entries.find(({ event }) => event.type === 'tool.approval_resolved')?.event;
  check(
    resolved?.type === 'tool.approval_resolved' ? resolved.data.arguments : null,
    { title: lodging.title, content: answer.answer },
    '拒绝事件沿用原始参数，忽略表单内容',
  );
  await engine.start(lodging, lodging.question);
  engine.decide(lodging.id, run.id, previous, 'approve', { title: '旧审批', body: '已过期' });
  check(inspect(engine).view.status, 'waiting_approval', '尝试提交上一轮确认卡');
});

test('页面操作贯通提问、出处、审批、会话切换和只读回放', async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole('button', { name: '开始核对' }));
  await user.click(screen.getByRole('button', { name: '停止核对' }));
  check(
    screen.queryByRole('button', { name: '停止核对' }),
    null,
    '点击停止后保持停止，直到用户明确重新提问',
  );
  await user.click(screen.getByRole('button', { name: '开始核对' }));
  const citationButton = await screen.findByRole('button', { name: '查看原文' }, { timeout: 2500 });
  await user.click(citationButton);
  await screen.findByText('差旅与报销 🧳', { exact: false }, { timeout: 2500 });
  const title = screen.getByRole('textbox', { name: '报告标题' });
  await user.clear(title);
  await user.type(title, '财务通知 650');
  await user.click(screen.getByRole('button', { name: '批准并生成' }));
  await screen.findByText('财务通知 650');
  await user.click(screen.getByRole('button', { name: /高铁席别核对/ }));
  check(!!screen.queryByText('财务通知 650'), false, '切换会话以后查找上一会话报告');
  await user.click(screen.getByRole('button', { name: /差旅制度核对/ }));
  check(
    screen.queryByRole('heading', { name: '已核验的原文片段' }),
    null,
    '切回原会话时，已打开的原文面板保持清空',
  );
  await user.click(screen.getByRole('button', { name: '查看回放' }));
  check(screen.queryByRole('button', { name: '批准并生成' }), null, '进入只读回放后检查审批入口');
  const slider = screen.getByRole('slider', { name: '回放位置' });
  fireEvent.change(slider, { target: { value: '4' } });
  await screen.findByRole('heading', { name: '当时的审批参数' });
  check(!!screen.queryByText('财务通知 650'), false, '回到最初等待确认时检查后来报告');
  fireEvent.change(slider, { target: { value: '0' } });
  await user.click(screen.getByRole('button', { name: '播放回放' }));
  await waitFor(
    () => check(Number((slider as HTMLInputElement).value) > 0, true, '播放后等待游标前进'),
    { timeout: 2500 },
  );
  await user.click(screen.getByRole('button', { name: '暂停回放' }));
  await user.click(screen.getByRole('button', { name: '返回实时' }));
  await screen.findByText('财务通知 650');
});
