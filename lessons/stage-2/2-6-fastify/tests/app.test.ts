import { Agent } from 'node:http';
import { test } from 'vitest';
import {
  AUTH,
  buildJudgeApp,
  check,
  controlledModel,
  deltaTexts,
  describe,
  errorCode,
  injectChat,
  KEYS,
  listen,
  onCleanup,
  postChat,
  quickModel,
  requireChatRoute,
  ROWS,
  type StreamClient,
  waitFor,
  WAIT_MS,
} from './support.ts';

const seconds = `${WAIT_MS / 1000} 秒`;

/** 后面的用例要先收到第一片才能往下判；收不到时说明是「逐片发出」那条没满足 */
function requireFirstPiece(client: StreamClient, what: string): void {
  check(
    deltaTexts(client).length >= 1,
    `${what}要先收到模型的第一片，可是一直没收到：先满足「回复逐片发出」那条要求`,
    '收到第一条 delta 事件',
    describe(client),
  );
}

test('回复逐片发出，事件格式和 2.5 相同', async () => {
  const model = controlledModel();
  const { app } = await buildJudgeApp(model.model);
  await requireChatRoute(app);
  const client = injectChat(app);

  model.push('第一行\n\n第二行');
  await waitFor(() => deltaTexts(client).length >= 1 || client.ended);
  check(
    deltaTexts(client).length >= 1,
    `模型给出第一片之后，客户端过了 ${seconds}还没收到它`,
    '收到一条 delta 事件',
    describe(client),
  );
  check(
    client.status === 200 &&
      String(client.headers['content-type']).startsWith('text/event-stream') &&
      String(client.headers['cache-control']).includes('no-cache'),
    '响应应该是 SSE：200，Content-Type: text/event-stream，Cache-Control: no-cache',
    '200，text/event-stream，no-cache',
    `${client.status}，${String(client.headers['content-type'])}，${String(client.headers['cache-control'])}`,
  );
  model.push('第二片');
  await waitFor(() => deltaTexts(client).length >= 2 || client.ended);
  model.end();
  await waitFor(() => client.ended);
  check(
    deltaTexts(client).join('') === '第一行\n\n第二行第二片' &&
      client.events.at(-1)?.event === 'done',
    '每片一条 delta 事件，data 是 {"text":"…"}，换行原样还原；最后一条是 done',
    'delta "第一行\\n\\n第二行"、delta "第二片"、done',
    `解析出的事件：${JSON.stringify(client.events)}`,
  );
});

test('客户端中途断开：模型的 signal 立刻取消，生成器的 finally 执行', async () => {
  for (const when of ['模型还没给出第一片时', '收到第一片之后'] as const) {
    const model = controlledModel();
    const { app } = await buildJudgeApp(model.model);
    await requireChatRoute(app);
    const client = postChat(await listen(app));
    await waitFor(() => model.calls === 1);
    if (when === '收到第一片之后') {
      model.push('第一片');
      await waitFor(() => deltaTexts(client).length >= 1);
      requireFirstPiece(client, '这一项检查收到第一片后断开，');
    }
    client.abort();
    await waitFor(() => model.signal?.aborted === true && model.finished);
    check(
      model.signal?.aborted === true,
      `${when}客户端断开，过了 ${seconds}，交给模型的 signal 还没取消。断开要看 reply.raw 的 close 事件`,
      'signal.aborted 为 true',
      model.calls === 0 ? '模型没有被调用' : `signal.aborted 为 ${String(model.signal?.aborted)}`,
    );
    check(
      model.finished,
      `${when}客户端断开，signal 已取消，但模型生成器的 finally 没有执行`,
      '生成器结束，finally 执行',
      '生成器还没结束',
    );
  }
});

test('模型出错：还没给出内容时返回 500，给出过内容后发 error 事件再结束', async () => {
  const early = controlledModel();
  const first = await buildJudgeApp(early.model);
  await requireChatRoute(first.app);
  const before = injectChat(first.app);
  await waitFor(() => early.calls === 1);
  early.fail(new Error('连不上模型服务'));
  await waitFor(() => before.ended);
  check(
    before.status === 500 &&
      !String(before.headers['content-type']).startsWith('text/event-stream'),
    '模型还没给出第一片就出错：这时响应头还没发，应该返回 500，而不是 200 加一条半截的流。拿到第一片再发响应',
    '500',
    describe(before),
  );

  const late = controlledModel();
  const second = await buildJudgeApp(late.model);
  const after = injectChat(second.app);
  late.push('前半段');
  await waitFor(() => deltaTexts(after).length >= 1);
  requireFirstPiece(after, '这一项检查给出「前半段」之后出错，');
  late.fail(new Error('模型服务中途断了'));
  await waitFor(() => after.ended);
  const last = after.events.at(-1);
  let code: unknown;
  try {
    code = (JSON.parse(last?.data ?? '') as { error?: { code?: unknown } }).error?.code;
  } catch {
    code = undefined;
  }
  check(
    after.status === 200 && last?.event === 'error' && typeof code === 'string' && after.ended,
    '模型给出「前半段」后出错：状态码 200 已经发出，在流里发一条 error 事件（data 为 {"error":{"code","message"}}），' +
      '然后正常结束。Fastify 不会替你做这件事：流里抛出的错误只会让连接中断',
    '200，delta "前半段"，然后 event: error，响应结束',
    describe(after),
  );
});

test('请求体不符合 Schema 返回 400，不调用模型', async () => {
  const model = controlledModel();
  const { app } = await buildJudgeApp(model.model);
  await requireChatRoute(app);
  const cases = [
    ['缺少 messages', {}],
    ['messages 是空数组', { messages: [] }],
    ['role 不是 user 或 assistant', { messages: [{ role: 'system', content: '你好' }] }],
    ['消息缺少 content', { messages: [{ role: 'user' }] }],
  ] as const;
  for (const [name, payload] of cases) {
    const reply = await app.inject({ method: 'POST', url: '/api/chat', headers: AUTH, payload });
    check(
      reply.statusCode === 400,
      `请求体${name}（${JSON.stringify(payload)}）时，Fastify 应该按路由的 body Schema 拒绝它`,
      '400',
      `${reply.statusCode} ${reply.body.slice(0, 200)}`,
    );
  }
  check(
    model.calls === 0,
    '请求体不合法时不应该调用模型',
    '模型没被调用',
    `调用了 ${model.calls} 次`,
  );
});

test('close() 时在途的流发一条 error 事件后结束，模型被取消，close() 随即返回', async () => {
  const model = controlledModel();
  const { app } = await buildJudgeApp(model.model);
  await requireChatRoute(app);
  const agent = new Agent({ keepAlive: true });
  onCleanup(() => agent.destroy());
  const client = postChat(await listen(app), agent);
  model.push('第一片');
  await waitFor(() => deltaTexts(client).length >= 1);
  requireFirstPiece(client, '这一项检查流进行到一半时调用 close()，');

  let closed = false;
  void app.close().then(() => (closed = true));
  await waitFor(() => client.ended && closed && model.finished);
  check(
    client.events.at(-1)?.event === 'error' && client.ended,
    client.ended
      ? '调用 close() 后流结束了，最后一条却不是 error 事件，连接是直接断开的。' +
          'preClose 取消模型后，模型抛出的错误要在 replyEvents 里接住，转成一条 service_unavailable 的 error 事件再结束；' +
          '先满足「模型出错……」那条要求，它检查的是同一处'
      : `调用 close() 后，在途的流应该在 ${seconds}内发一条 error 事件（告诉客户端稍后重试）然后结束。` +
          'Fastify 关闭时会等在途的请求结束，流不会自己结束：在 preClose 钩子里结束它们',
    '最后一条是 error 事件，响应结束',
    `收到的事件：${JSON.stringify(client.events)}，响应${client.ended ? '已经' : '还没有'}结束`,
  );
  check(
    model.signal?.aborted === true && model.finished,
    '关闭时结束的流，模型也要被取消，生成器的 finally 要执行',
    'signal.aborted 为 true，生成器结束',
    `signal.aborted 为 ${String(model.signal?.aborted)}，生成器${model.finished ? '已' : '没有'}结束`,
  );
  check(
    closed,
    `流结束了，close() 过了 ${seconds}还没返回。preClose 要等这些流的连接关掉再返回，` +
      'Fastify 随后关闭空闲连接时才能把它们一并关掉；否则要等 keep-alive 超时（Fastify 默认 72 秒）',
    'close() 很快返回',
    'close() 还没返回',
  );
});

test('/api 下没带或带错密钥返回 401 和 WWW-Authenticate: Bearer；/healthz 不用密钥', async () => {
  const model = quickModel();
  const { app } = await buildJudgeApp(model.model);
  await requireChatRoute(app);
  const valid = { messages: [{ role: 'user', content: '你好' }] };
  const cases = [
    ['没带 Authorization', {}, valid],
    ['密钥不对', { authorization: 'Bearer wrong-key' }, valid],
    ['方案不是 Bearer', { authorization: `Basic ${KEYS.a}` }, valid],
    ['没带 Authorization，请求体也不符合 Schema', {}, {}],
  ] as const;
  for (const [name, headers, payload] of cases) {
    const reply = await app.inject({ method: 'POST', url: '/api/chat', headers, payload });
    const hint =
      payload === valid
        ? '鉴权钩子没生效时，先看它是不是只加在了插件自己的子作用域里'
        : '密钥不对就不必读请求体：鉴权要放在 onRequest 钩子里，它在解析和校验请求体之前执行；' +
          '放在 preHandler 里时，请求体先被校验，得到的是 400';
    check(
      reply.statusCode === 401 &&
        reply.headers['www-authenticate'] === 'Bearer' &&
        errorCode(reply.body) === 'unauthorized',
      `POST /api/chat，${name}：应该返回 401、响应头 WWW-Authenticate: Bearer 和 {"error":{"code":"unauthorized",…}}。${hint}`,
      '401，WWW-Authenticate: Bearer，unauthorized',
      `${reply.statusCode}，WWW-Authenticate: ${String(reply.headers['www-authenticate'] ?? '（没有）')}，${reply.body.slice(0, 150)}`,
    );
  }
  check(
    model.calls === 0,
    '没通过鉴权的请求不应该调用模型',
    '模型没被调用',
    `调用了 ${model.calls} 次`,
  );

  const lower = await app.inject({
    method: 'POST',
    url: '/api/chat',
    headers: { authorization: `bearer ${KEYS.a}` },
    payload: {},
  });
  check(
    lower.statusCode !== 401,
    '方案名不区分大小写：bearer（小写）加正确的密钥应该通过鉴权（请求体是空对象，通过鉴权后应该是 400）',
    '不是 401',
    `${lower.statusCode}`,
  );
  const health = await app.inject({ method: 'GET', url: '/healthz' });
  check(
    health.statusCode === 200 && health.body === '{"ok":true}',
    '/healthz 不在 /api 下，不需要密钥，返回 {"ok":true}',
    '200 {"ok":true}',
    `${health.statusCode} ${health.body.slice(0, 150)}`,
  );
});

test('请求编号：合法的 x-request-id 沿用，否则生成；写回响应头，日志里的 reqId 与它一致', async () => {
  const { app, logs } = await buildJudgeApp(quickModel().model);
  const cases = [
    ['带了合法的编号', 'req-42.abc_DEF', '/healthz', {}],
    ['没带编号', undefined, '/healthz', {}],
    ['编号里有空格', 'bad id', '/healthz', {}],
    ['编号太长（200 个字符）', 'x'.repeat(200), '/healthz', {}],
    ['没通过鉴权的 401 响应', 'req-401', '/api/chat', {}],
    ['流式的回复', 'req-stream', '/api/chat', AUTH],
  ] as const;
  for (const [name, sent, url, extra] of cases) {
    const headers = sent === undefined ? { ...extra } : { ...extra, 'x-request-id': sent };
    const method = url === '/api/chat' ? 'POST' : 'GET';
    const payload =
      url === '/api/chat' ? { messages: [{ role: 'user', content: '你好' }] } : undefined;
    const reply = await app.inject({ method, url, headers, payload });
    const id = reply.headers['x-request-id'];
    const valid = sent !== undefined && /^[A-Za-z0-9._-]{1,128}$/.test(sent);
    check(
      typeof id === 'string' && id !== '' && (valid ? id === sent : id !== sent),
      `${name}：响应头 x-request-id ${valid ? '应该原样沿用请求带来的编号' : '应该是新生成的编号'}` +
        (name.startsWith('没通过') ? '。401 也是响应，编号要写回所有响应：钩子加在根上' : '') +
        (name === '流式的回复'
          ? '。流式响应也要带：用 reply.send 发出流，onSend 钩子才会执行'
          : ''),
      valid ? `x-request-id: ${sent}` : 'x-request-id: 一个新生成的编号',
      `x-request-id: ${typeof id === 'string' ? id.slice(0, 60) : '（没有）'}`,
    );
    check(
      logs.some((line) => line['reqId'] === id),
      `${name}：日志里应该有 reqId 等于响应头 x-request-id 的行，日志和响应才对得上`,
      `某行日志的 reqId 为 ${String(id)}`,
      `日志里的 reqId：${[...new Set(logs.map((line) => String(line['reqId'])))].slice(-3).join('、') || '（没有日志）'}`,
    );
  }
});

test('查询会话：响应里只有 Schema 声明的字段；别人的、不存在的、编号格式不对的会话都返回 404', async () => {
  const { app } = await buildJudgeApp(quickModel().model);
  const anonymous = await app.inject({ method: 'GET', url: '/api/sessions/ses_a1' });
  check(
    anonymous.statusCode === 401 ||
      (anonymous.statusCode === 404 && anonymous.body.includes('not found')),
    '查询会话靠鉴权得到的 request.userId 判断归属：没带密钥的请求应该被拦下（401）。先满足「/api 下没带或带错密钥返回 401……」那条要求',
    '没带密钥时 401',
    `${anonymous.statusCode} ${anonymous.body.slice(0, 120)}`,
  );
  const own = await app.inject({ method: 'GET', url: '/api/sessions/ses_a1', headers: AUTH });
  check(
    !(own.statusCode === 404 && own.body.includes('not found')),
    '还没有 GET /api/sessions/:id 这个路由：按第 3 步写好 routes/sessions.ts 并注册到 /api 下',
    'GET /api/sessions/:id 存在',
    `${own.statusCode} ${own.body.slice(0, 120)}`,
  );
  check(
    own.statusCode === 200,
    '用 a 的密钥查 a 自己的会话 ses_a1，应该返回 200',
    '200',
    `${own.statusCode} ${own.body.slice(0, 200)}`,
  );
  const session = (JSON.parse(own.body) as { session?: Record<string, unknown> }).session ?? {};
  const row = ROWS[0] as Record<string, unknown>;
  const keys = Object.keys(session).sort().join(', ');
  check(
    keys === 'created_at, id, title, updated_at',
    '存储层返回的这一行里还有 owner_id、prompt_tokens、api_key_hash，响应里不该出现：' +
      '给路由写响应 Schema（response 的 200），只列出 id、title、created_at、updated_at',
    '{ "session": { id, title, created_at, updated_at } }',
    `session 里的字段：${keys || '（没有）'}`,
  );
  check(
    ['id', 'title', 'created_at', 'updated_at'].every((key) => session[key] === row[key]),
    '会话字段的值应该和存储层的一致',
    JSON.stringify({ id: row['id'], title: row['title'] }),
    JSON.stringify(session),
  );
  for (const [name, url, why] of [
    ['b 的会话', '/api/sessions/ses_b1', '别人的会话和不存在的一样，不让人试出哪些编号存在'],
    ['不存在的会话', '/api/sessions/ses_nope', '查不到就是不存在'],
    [
      '编号格式不对的会话 abc',
      '/api/sessions/abc',
      '编号格式不对的会话一定不存在，和不存在的一样处理，不另回 400',
    ],
  ] as const) {
    const reply = await app.inject({ method: 'GET', url, headers: AUTH });
    check(
      reply.statusCode === 404 && errorCode(reply.body) === 'not_found',
      `用 a 的密钥查${name}，应该返回 404 和 {"error":{"code":"not_found",…}}：${why}`,
      '404 not_found',
      `${reply.statusCode} ${reply.body.slice(0, 200)}`,
    );
  }
});
