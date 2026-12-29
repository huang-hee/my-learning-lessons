import { vi } from 'vitest';
import type { AskResult, Knowledge } from '../solution/src/contracts';
import {
  answer,
  check,
  citation,
  document,
  emptySource,
  inspect,
  knowledge,
  KnowledgeError,
  lodging,
  RunEngine,
  test,
  train,
} from './support';

test('同一会话不重复提问，不同会话各等各的', async () => {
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
  void engine.start(lodging, '等确认时又问');
  check(ask.mock.calls.length, 2, '等人确认时再次提问，数一共问了几次知识库');
  const ids = [lodging.id, train.id].map((id) => inspect(engine, id).run.id);
  check(
    ids.filter((id) => !/^[\w-]{1,64}$/.test(id)),
    [],
    '找监控认不出的任务编号。编号只用字母、数字、下划线和连字符，最多 64 个字',
  );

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

test('停止、拒答、失败以后都能重新提问，旧结果写不进来', async () => {
  {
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
  }
  {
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
    check(
      [failed.status, failed.issue],
      ['failed', '知识库响应超时，请重试。'],
      '记录请求失败原因',
    );
    await engine.start(lodging, lodging.question);
    check(inspect(engine).view.status, 'waiting_approval', '失败后重新尝试');

    const { run } = inspect(engine);
    engine.stop(lodging.id, run.id);
    engine.stop(lodging.id, run.id);
    check(
      run.entries.slice(4).map(({ event }) => event.type),
      ['run.cancelled'],
      '等人确认时连点两次停止，看停止以后写了哪些事件',
    );

    const secret = 'connect ECONNREFUSED 10.0.0.8:4120';
    const internal = new RunEngine(knowledge({ ask: () => Promise.reject(new TypeError(secret)) }));
    await internal.start(lodging, lodging.question);
    const { status, issue } = inspect(internal).view;
    check(
      [status, issue.trim() !== '', issue.includes(secret)],
      ['failed', true, false],
      `提问时抛出内部错误「${secret}」，看任务状态、有没有提示、提示里有没有错误原文`,
    );
  }
});

test('只显示最后一次打开的原文', async () => {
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

  for (const [action, reply] of [
    ['返回的是另一个版本', () => Promise.resolve(newerDocument)],
    ['知识库连不上', () => Promise.reject(new KnowledgeError('network', '无法连接知识库'))],
  ] as const) {
    const failing = new RunEngine(knowledge({ document: reply }));
    await failing.start(lodging, lodging.question);
    const current = inspect(failing);
    await failing.readSource(lodging.id, current.run.id, current.view.citations[0]!);
    const { status, issue, excerpt } = failing.getSource(lodging.id);
    check(
      [status, issue.trim() !== '', excerpt],
      ['error', true, ''],
      `读原文时${action}，看面板状态、有没有提示、摘录`,
    );
  }
});

test('批准保存改过的内容且只算一次，拒绝不生成报告', async () => {
  {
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
  }
  {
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
    const resolved = run.entries.find(
      ({ event }) => event.type === 'tool.approval_resolved',
    )?.event;
    check(
      resolved?.type === 'tool.approval_resolved' ? resolved.data.arguments : null,
      { title: lodging.title, content: answer.answer },
      '拒绝事件沿用原始参数，忽略表单内容',
    );
    await engine.start(lodging, lodging.question);
    engine.decide(lodging.id, run.id, previous, 'approve', { title: '旧审批', body: '已过期' });
    const next = inspect(engine).run.id;
    engine.decide(lodging.id, next, previous, 'approve', { title: '旧审批', body: '已过期' });
    check(inspect(engine).view.status, 'waiting_approval', '尝试提交上一轮确认卡');
  }
});
