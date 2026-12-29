import { afterEach, expect, vi } from 'vitest';
import {
  answer,
  check,
  citation,
  createHttpKnowledge,
  document,
  lodging,
  test,
  verifiedExcerpt,
  type RequestError,
} from './support';

afterEach(() => vi.useRealTimers());

const gatewayFor = (outcome: Response | Error) =>
  createHttpKnowledge(() =>
    outcome instanceof Response ? Promise.resolve(outcome) : Promise.reject(outcome),
  );
/** 抛出的 KnowledgeError 的 code */
const failure = (work: Promise<unknown>) =>
  work.then(
    () => '没有抛错',
    (error: unknown) => (error as RequestError).code ?? String(error),
  );

test('提问和回读原文都走指定的知识库和版本，拒答不算错误', async () => {
  {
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
  }
  {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ status: 'refused', reason: 'no_evidence', answer: null, citations: [] }),
      );
    const gateway = createHttpKnowledge(send);
    const signal = new AbortController().signal;
    check(
      await gateway.ask('travel', '审批金额', signal),
      { status: 'refused', reason: 'no_evidence' },
      '读取可解释的拒答',
    );

    const page = '<!doctype html><title>Bad Gateway</title>';
    const reply = (value: object) => Response.json({ ...answer, ...value });
    const cite = (value: object) => reply({ citations: [{ ...citation, ...value }] });
    for (const [action, response, expected] of [
      ['网关返回 502 和一张 HTML 错误页', new Response(page, { status: 502 }), 'http_502'],
      ['返回 200，正文却是一张 HTML 页面', new Response(page), 'invalid_response'],
      ['网络断开，请求发不出去', new TypeError('Failed to fetch'), 'network'],
      ['答复是空的', reply({ answer: ' ' }), 'invalid_response'],
      ['有答复，没有引用', reply({ citations: [] }), 'invalid_response'],
      ['引用只有文档编号', reply({ citations: [{ doc_id: 'a' }] }), 'invalid_response'],
      ['引用的 start 是负数', cite({ start: -1 }), 'invalid_response'],
      ['引用的 end 和 start 相等', cite({ end: citation.start }), 'invalid_response'],
    ] as const) {
      check(
        await failure(gatewayFor(response).ask('travel', '住宿标准', signal)),
        expected,
        action,
      );
    }
    for (const [action, response, expected] of [
      ['回读不存在的版本', Response.json({ error: 'not_found' }, { status: 404 }), 'http_404'],
      ['原文里没有正文', Response.json({ ...document, markdown: null }), 'invalid_response'],
      ['原文的版本号是文字', Response.json({ ...document, version: '2' }), 'invalid_response'],
    ] as const) {
      check(await failure(gatewayFor(response).document(citation, signal)), expected, action);
    }
  }
});

test('停止和超时能分清', async () => {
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
  check(((await expired) as RequestError).code, 'timeout', '上游没有响应');
});

test('按码点核对摘录，拒绝错版和错位', () => {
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
