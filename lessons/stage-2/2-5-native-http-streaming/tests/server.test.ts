import { spawn } from 'node:child_process';
import { Agent } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { ChatModel } from '../solution/src/model.ts';
import {
  check,
  controlledModel,
  deltaTexts,
  describe,
  errorCode,
  fixedModel,
  postChat,
  postRaw,
  rawConnect,
  sleep,
  startServer,
  target,
  waitFor,
  WAIT_MS,
} from './support.ts';

const seconds = `${WAIT_MS / 1000} 秒`;

/** 后面的用例要先收到第一片才能往下判；收不到时说明是「逐片发出」那条没满足 */
function requireFirstPiece(client: ReturnType<typeof postChat>, what: string): void {
  check(
    deltaTexts(client).length >= 1,
    `${what}要先收到模型的第一片，可是一直没收到：先满足「回复逐片发出」那条要求`,
    '收到第一条 delta 事件',
    describe(client),
  );
}

test('回复逐片发出：模型给出一片，客户端就收到一片', async () => {
  const model = controlledModel();
  const { port } = await startServer({ model: model.model });
  const client = postChat(port);

  model.push('第一片');
  await waitFor(() => deltaTexts(client).length >= 1 || client.ended);
  check(
    deltaTexts(client).length >= 1,
    `模型给出第一片之后，客户端过了 ${seconds}还没收到它：服务端可能在等模型全部生成完才一起发出`,
    '收到一条 delta 事件',
    describe(client),
  );

  model.push('第二片');
  await waitFor(() => deltaTexts(client).length >= 2 || client.ended);
  check(
    deltaTexts(client).length >= 2,
    '模型给出第二片之后，客户端没有及时收到它',
    '收到第二条 delta 事件',
    describe(client),
  );
  check(
    deltaTexts(client).join('') === '第一片第二片',
    '两条 delta 事件都收到了，内容却和模型给出的对不上：先满足「响应是 SSE……」那条要求',
    '两条 delta 的 text 依次是 "第一片"、"第二片"',
    `解析出的事件：${JSON.stringify(client.events)}`,
  );

  model.end();
  await waitFor(() => client.ended);
  check(
    client.events.at(-1)?.event === 'done',
    '模型结束后，流应该以一条 done 事件结束',
    '最后一条事件是 done，随后响应结束',
    describe(client),
  );
});

test('响应是 SSE，1.4 的解析器能读出每一片：回复里的换行和空行原样还原，最后一条是 done', async () => {
  const pieces = ['第一行\n第二行', '\n\n', '空行之后', '\r\n回车换行', '😀'];
  const { port } = await startServer({ model: fixedModel(pieces) });
  const client = postChat(port);
  await waitFor(() => client.ended || client.failed);

  check(
    client.status === 200 && String(client.headers['content-type']).startsWith('text/event-stream'),
    'SSE 响应的状态码是 200，Content-Type 是 text/event-stream，浏览器和 1.4 的 readEvents 才会按事件流来读',
    '200，Content-Type: text/event-stream',
    describe(client),
  );
  check(
    String(client.headers['cache-control']).includes('no-cache'),
    '事件流要带 Cache-Control: no-cache，不让浏览器和中间的代理缓存它',
    'Cache-Control: no-cache',
    `Cache-Control: ${client.headers['cache-control'] ?? '（没有）'}`,
  );
  const texts = deltaTexts(client);
  const broken = texts.findIndex((text) => text === undefined);
  check(
    broken === -1,
    `第 ${broken + 1} 条 delta 事件的 data 不是 {"text": "…"} 这样的一行 JSON。` +
      '回复里的换行如果原样写进 data，SSE 会按换行切行，换行后面的部分就不算这条 data 了',
    '每条 delta 的 data 都是 JSON，换行写成 \\n',
    `解析出的事件：${JSON.stringify(client.events)}`,
  );
  check(
    texts.join('') === pieces.join(''),
    '把 delta 事件的 text 按顺序拼起来，应该和模型给出的回复一字不差',
    JSON.stringify(pieces.join('')),
    JSON.stringify(texts.join('')),
  );
  check(
    client.events.at(-1)?.event === 'done',
    '模型结束后，最后一条事件应该是 done，客户端靠它知道回复是完整的',
    'event: done',
    `最后一条：${JSON.stringify(client.events.at(-1) ?? '（没有事件）')}`,
  );
});

test('客户端中途断开：模型的 signal 立刻取消，生成器的 finally 执行', async () => {
  for (const when of ['模型还没给出第一片时', '收到第一片之后'] as const) {
    const model = controlledModel();
    const { port } = await startServer({ model: model.model });
    const client = postChat(port);
    await waitFor(() => model.calls === 1);
    if (when === '收到第一片之后') {
      model.push('第一片');
      await waitFor(() => deltaTexts(client).length >= 1);
      requireFirstPiece(client, '这一项检查收到第一片后断开，');
    }
    client.destroy();
    await waitFor(() => model.signal?.aborted === true && model.finished);
    check(
      model.signal?.aborted === true,
      `${when}客户端断开，过了 ${seconds}，交给模型的 signal 还没取消，模型会一直生成下去。` +
        '断开要看 res 的 close 事件（req 的 close 在请求体读完时就触发了）',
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

test('请求体不是 JSON，或者不是 { messages: [...] }，返回 400', async () => {
  const model = controlledModel();
  const { port } = await startServer({ model: model.model });
  const cases = [
    ['不是 JSON', '你好'],
    ['messages 不是数组', '{"messages":"你好"}'],
    ['消息缺少 content', '{"messages":[{"role":"user"}]}'],
  ] as const;
  for (const [name, body] of cases) {
    const reply = await postRaw(port, body);
    check(
      reply.status === 400 && errorCode(reply.body) === 'invalid_request',
      `请求体${name}（${body}）时，应该返回 400 和 {"error":{"code":"invalid_request",…}}`,
      '400，error.code 为 invalid_request',
      `${reply.status} ${reply.body.slice(0, 200)}`,
    );
  }
  check(
    model.calls === 0,
    '请求体不合法时不应该调用模型',
    '模型没被调用',
    `调用了 ${model.calls} 次`,
  );
});

test('请求体超过上限：立刻返回 413 并关掉连接，不等它传完', async () => {
  const model = controlledModel();
  const { port } = await startServer({ model: model.model, maxBodyBytes: 1024 });
  const head = 'POST /api/chat HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n';

  // 声明了 1 MB，只发 10 个字节就停住
  const declared = await rawConnect(port);
  declared.socket.write(`${head}Content-Length: 1048576\r\n\r\n{"messages`);
  await waitFor(() => declared.closed);
  const declaredStatus = declared.received.split('\r\n')[0] ?? '';
  check(
    declaredStatus.includes(' 413 '),
    `请求头声明 Content-Length: 1048576，超过上限 1024 字节，只发了 10 个字节就停住。${seconds}内应该收到 413：` +
      '看到声明的长度超了就直接回复，不用等请求体',
    'HTTP/1.1 413 …',
    declaredStatus === '' ? '没有收到任何回复' : declaredStatus,
  );
  check(
    declared.closed,
    '回了 413，但连接还开着：不关的话，Node 会为了复用这条连接把剩下的请求体读完再丢掉，对方传多少就得收多少',
    '回复后关闭连接（响应头带 Connection: close）',
    '连接还开着',
  );

  // 不带长度的分块请求：发出 1536 字节后停住，不结束请求
  const chunked = await rawConnect(port);
  const part = 'x'.repeat(512);
  chunked.socket.write(`${head}Transfer-Encoding: chunked\r\n\r\n`);
  for (let i = 0; i < 3; i += 1) chunked.socket.write(`200\r\n${part}\r\n`);
  await waitFor(() => chunked.closed);
  const chunkedStatus = chunked.received.split('\r\n')[0] ?? '';
  check(
    chunkedStatus.includes(' 413 ') && chunked.closed,
    `分块发送的请求体没有 Content-Length，发出 1536 字节（上限 1024）后停住、不结束请求。${seconds}内应该收到 413 并断开：` +
      '要边收边数，超过上限立刻回复，不能等请求体传完',
    'HTTP/1.1 413 …，随后连接关闭',
    chunkedStatus === ''
      ? '没有收到任何回复'
      : `${chunkedStatus}，连接${chunked.closed ? '已关闭' : '还开着'}`,
  );
  check(
    model.calls === 0,
    '请求体太大时不应该调用模型',
    '模型没被调用',
    `调用了 ${model.calls} 次`,
  );
});

test('模型出错：还没给出内容时返回 500，给出过内容后发 error 事件再结束', async () => {
  const silence = console.error;
  console.error = () => {}; // 服务端打印的错误日志不混进判题输出
  try {
    const early = controlledModel();
    const first = await startServer({ model: early.model });
    const before = postChat(first.port);
    await waitFor(() => early.calls === 1);
    early.fail(new Error('连不上模型服务'));
    await waitFor(() => before.ended || before.failed);
    check(
      before.status === 500 && errorCode(before.text) === 'internal_error',
      '模型还没给出第一片就出错：这时响应头还没发，应该返回 500 和 {"error":{"code":"internal_error",…}}，' +
        '而不是 200 加一条半截的流。拿到第一片再发响应头',
      '500，error.code 为 internal_error',
      describe(before),
    );

    const late = controlledModel();
    const second = await startServer({ model: late.model });
    const after = postChat(second.port);
    late.push('前半段');
    await waitFor(() => deltaTexts(after).length >= 1);
    requireFirstPiece(after, '这一项检查给出「前半段」之后出错，');
    late.fail(new Error('模型服务中途断了'));
    await waitFor(() => after.ended || after.failed);
    const last = after.events.at(-1);
    let code: unknown;
    try {
      code = (JSON.parse(last?.data ?? '') as { error?: { code?: unknown } }).error?.code;
    } catch {
      code = undefined;
    }
    check(
      after.status === 200 && last?.event === 'error' && typeof code === 'string' && after.ended,
      '模型给出「前半段」后出错：状态码 200 已经发出去改不了，已发的内容保留，' +
        '再发一条 error 事件（data 为 {"error":{"code","message"}}）然后正常结束响应',
      '200，delta "前半段"，然后 event: error，响应结束',
      describe(after),
    );
  } finally {
    console.error = silence;
  }
});

test('模型长时间没有新内容时，定时发心跳注释', async () => {
  const model = controlledModel();
  const { port } = await startServer({ model: model.model, heartbeatMs: 20 });
  const client = postChat(port);
  model.push('第一片');
  await waitFor(() => deltaTexts(client).length >= 1);
  requireFirstPiece(client, '这一项检查收到第一片之后的心跳，');
  const comments = () =>
    client.text.split(/\r\n|\r|\n/).filter((line) => line.startsWith(':')).length;
  await waitFor(() => comments() >= 2);
  check(
    comments() >= 2,
    `heartbeatMs 为 20，收到第一片后模型停住。${seconds}内应该收到至少 2 条冒号开头的注释行，` +
      '不然中间的代理会以为连接空闲而把它断开',
    '至少 2 条 : 开头的行',
    `${comments()} 条`,
  );
  model.end();
  await waitFor(() => client.ended);
});

test('客户端读得慢时，暂停向模型要数据；这时断开，模型照样被取消', async () => {
  const total = 2048; // 每片 32 KB，共 64 MB，远大于两端的套接字缓冲区
  const piece = 'x'.repeat(32 * 1024);
  const state = { pulls: 0, finished: false };
  const model: ChatModel = async function* (_messages, signal) {
    try {
      while (state.pulls < total) {
        state.pulls += 1;
        yield piece;
      }
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    } finally {
      state.finished = true;
    }
  };
  const { port } = await startServer({ model });
  const slow = await rawConnect(port);
  slow.socket.write(
    `POST /api/chat HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(
      '{"messages":[{"role":"user","content":"你好"}]}',
    )}\r\n\r\n{"messages":[{"role":"user","content":"你好"}]}`,
  );
  slow.socket.pause(); // 一个字节都不读

  // 等到服务端不再要数据（连续 300 毫秒片数不变）或者把模型要空
  let last = -1;
  let stable = 0;
  for (let i = 0; i < 100 && stable < 3 && state.pulls < total; i += 1) {
    await sleep(100);
    stable = state.pulls === last ? stable + 1 : 0;
    last = state.pulls;
  }
  check(
    state.pulls < total / 2,
    `客户端一个字节都不读，服务端还是向模型要了 ${state.pulls} 片（每片 32 KB），没发出去的都堆在进程内存里。` +
      'res.write 返回 false 时要等 drain 事件再要下一片',
    `不到 ${total / 2} 片就停下来等`,
    `要了 ${state.pulls} 片，约 ${Math.round(state.pulls / 32)} MB`,
  );

  slow.socket.destroy();
  await waitFor(() => state.finished);
  check(
    state.finished,
    `服务端在等客户端读数据（drain）时，客户端断开了，${seconds}后模型还没结束：断开的连接不会再有 drain 事件，` +
      '等 drain 时也要能被取消（events.once 的 signal 选项）',
    '模型生成器结束',
    '模型还在等',
  );
});

test('close() 不再接新连接、等在途的流结束；超过等待时间就断开并取消模型，进程能退出', async () => {
  const model = controlledModel();
  const { chat, port } = await startServer({ model: model.model });
  const agent = new Agent({ keepAlive: true });
  const client = postChat(port, undefined, agent);
  model.push('第一片');
  await waitFor(() => deltaTexts(client).length >= 1);
  requireFirstPiece(client, '这一项检查流进行到一半时调用 close()，');

  let closed = false;
  const closing = chat.close(10_000).then(() => (closed = true));
  const refused = await new Promise<boolean>((resolve) => {
    const probe = connect(port, '127.0.0.1');
    probe.on('connect', () => {
      probe.destroy();
      resolve(false);
    });
    probe.on('error', () => resolve(true));
  });
  check(
    refused,
    '调用 close() 之后，服务端还在接受新连接',
    '新连接被拒绝（ECONNREFUSED）',
    '连上了',
  );
  await sleep(50);
  check(
    !client.ended && !client.failed && !closed,
    'close() 应该等在途的流自己结束，不能一调用就把它断开',
    '流还在继续',
    client.failed ? '连接被断开了' : client.ended ? '流已经结束' : 'close() 已经返回',
  );

  model.push('第二片');
  model.end();
  await waitFor(() => client.ended);
  await waitFor(() => closed);
  agent.destroy();
  check(
    closed,
    `在途的流结束后，close() 过了 ${seconds}还没返回。请求结束后，这条 keep-alive 连接成了空闲连接，` +
      '默认要等 keepAliveTimeout（5 秒）才会被关掉。关闭期间，每个请求结束时调用 server.closeIdleConnections()',
    'close() 很快返回',
    `流${client.ended ? '已经' : '还没有'}结束，close() 还没返回`,
  );
  await closing;

  // 一条永远不结束的流：close(200) 到时间就要断开它，之后进程要能自己退出
  const stuck = await runCloseChild('stuck');
  check(
    stuck.result?.closed === true,
    '一条不会结束的流，close(200) 过了 200 毫秒应该强制断开它（server.closeAllConnections()），然后返回',
    'close(200) 返回',
    stuck.result === undefined
      ? `子进程没有报告结果，输出：${stuck.output.slice(0, 300)}`
      : '3 秒后 close(200) 还没返回',
  );
  check(
    stuck.result?.finished === true,
    'close(200) 强制断开了连接，模型却没有被取消：断开会触发 res 的 close 事件，那里要取消模型',
    '模型生成器结束',
    '模型还在等',
  );
  check(
    stuck.exited !== 'timeout',
    'close() 返回后，进程应该能自己退出。还有东西让它活着：没清掉的定时器（比如心跳）或没关的连接',
    '进程退出',
    `${CHILD_EXIT_MS / 1000} 秒后进程还在`,
  );
  expect(stuck.exited).toBe(0);

  // 等待时间很长、流自己结束：close() 返回后进程要马上退出，不能被强制断开的定时器拖住
  const ends = await runCloseChild('ends');
  check(
    ends.result?.closed === true,
    '调用 close(60000) 后流正常结束，close() 应该随之返回',
    'close() 返回',
    ends.result === undefined
      ? `子进程没有报告结果，输出：${ends.output.slice(0, 300)}`
      : '3 秒后 close() 还没返回',
  );
  check(
    ends.exited !== 'timeout',
    '调用 close(60000) 后流正常结束、close() 也返回了，进程却没有退出。' +
      'close() 里设的「到时间强制断开」的定时器还在等那 60 秒：所有连接关掉后要用 clearTimeout 清掉它',
    `close() 返回后 ${CHILD_EXIT_MS / 1000} 秒内进程退出`,
    `${CHILD_EXIT_MS / 1000} 秒后进程还在`,
  );
  expect(ends.exited).toBe(0);
}, 30_000);

/** 子进程里的流结束后，进程最多等多久必须退出。正确的代码几十毫秒就退出 */
const CHILD_EXIT_MS = 8000;

/** 在单独的进程里跑 fixtures/close-child.ts，返回它报告的结果和退出码 */
async function runCloseChild(mode: 'stuck' | 'ends') {
  const child = spawn(
    process.execPath,
    [join(import.meta.dirname, 'fixtures', 'close-child.ts'), target, mode],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const exited = await Promise.race([
    new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code))),
    sleep(CHILD_EXIT_MS).then(() => 'timeout' as const),
  ]);
  if (exited === 'timeout') child.kill('SIGKILL');
  const report = output.split('\n').find((line) => line.startsWith('{'));
  const result = report
    ? (JSON.parse(report) as { closed: boolean; finished: boolean })
    : undefined;
  return { exited, output, result };
}
