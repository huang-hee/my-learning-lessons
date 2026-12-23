// 第 4 步：续传与补发。缓存、按序号补发、上游断线重连、重复和缺口
import { afterAll, beforeAll, describe, test } from 'vitest';
import {
  Client,
  expectContiguous,
  fail,
  Failure,
  seqList,
  short,
  WAIT_MS,
} from '../src/harness/client.ts';
import { startGateway, type Gateway } from '../src/harness/gateway.ts';
import {
  emitDeltas,
  eventRequests,
  startUpstream,
  type FakeAgent,
} from '../src/harness/upstream.ts';

let agent: FakeAgent;
let gateway: Gateway;
beforeAll(async () => {
  agent = await startUpstream({ autoClose: false });
  gateway = await startGateway({ upstreamUrl: agent.url, autoStop: false });
});
afterAll(async () => {
  await gateway?.stop();
  await agent?.close();
});

/**
 * 等这个任务的事件流被请求到 count 次：断线后第一次重连只等 UPSTREAM_RETRY_MS（50 毫秒），跳号时立即重连，
 * 上限 2 秒留了 40 倍。订阅已经结束时网关不会再重连，立即失败
 */
async function waitRequests(
  agent: FakeAgent,
  runId: string,
  count: number,
  explain: string,
  client: Client,
  id: string,
): Promise<void> {
  const deadline = Date.now() + 2000;
  while (eventRequests(agent, runId).length < count) {
    const end = client
      .of(id)
      .find((message) => message.type === 'unsubscribed' || message.type === 'resync_required');
    if (end !== undefined || Date.now() > deadline) {
      const received = `订阅收到的序号：${seqList(client.eventsOf(id))}`;
      fail(
        explain,
        `上游的事件流共被请求 ${count} 次`,
        `${eventRequests(agent, runId).length} 次，${end === undefined ? '2 秒内没有重连' : `订阅已经结束（${short(end)}）`}；${received}${client.notes()}`,
      );
    }
    await new Promise((resolveLater) => setTimeout(resolveLater, 10));
  }
}

describe('第 4 步 续传与补发', () => {
  test('last_seq 比网关缓存的还旧：另向上游请求一次补齐，再接上实时事件，不重不漏；缓存里有的不再请求；比已收到的还新，交给上游判断，回 invalid_cursor', async () => {
    const small = await startGateway({ upstreamUrl: agent.url, env: { RUN_BUFFER_SIZE: '3' } });
    const run = agent.createRun('你好');
    const early = await Client.connect(small);
    await early.subscribe('s', `run:${run.id}`);
    run.start();
    emitDeltas(run, 9);
    await early.waitSeq('s', 10);
    // 缓存只留最近 3 个（8～10），从 2 号之后补需要回上游
    const late = await Client.connect(small);
    await late.subscribe('old', `run:${run.id}`, 2);
    await late.subscribe('new', `run:${run.id}`, 8);
    await late.waitSeq('old', 10);
    emitDeltas(run, 2);
    expectContiguous(await late.waitSeq('old', 12), 3, 12, 'last_seq 为 2 的订阅 ');
    expectContiguous(await late.waitSeq('new', 12), 9, 12, 'last_seq 为 8 的订阅 ');
    const requests = eventRequests(agent, run.id).length;
    if (requests !== 2) {
      fail(
        '缓存只留 RUN_BUFFER_SIZE（3）个事件：比它早的另向上游请求一次，缓存里有的直接补发',
        '上游的事件流共被请求 2 次（共用的一次、补发 last_seq 2 的一次）',
        `${requests} 次`,
      );
    }
    // 网关已经连着上游、知道最后序号是 12：last_seq 更大的不能直接拒绝（可能只是还没收到），交给上游判断
    const far = await late.subscribeExpectingError('far', `run:${run.id}`, 20);
    if (far.type !== 'error' || far['code'] !== 'invalid_cursor') {
      fail(
        '别的订阅已经连着上游时，last_seq 比已收到的还新：另向上游请求，上游回 400 就是 invalid_cursor',
        'error invalid_cursor',
        short(far),
      );
    }
  });

  // 客户端订阅后先不读，历史（6 MB）超过操作系统的套接字缓冲区，补发就停在中途；
  // 任务在这时继续写事件，等别的订阅都收到了，再让它读。先后由数据量和消息决定，不靠等待时间
  test.each([
    ['补发途中任务继续写事件', false],
    ['任务在补发途中结束', true],
  ])('%s：从头订阅、带 last_seq 订阅，收到的事件都不丢、不重、不乱序', async (_name, ends) => {
    const small = await startGateway({
      upstreamUrl: agent.url,
      env: { RUN_BUFFER_SIZE: '4', MAX_BUFFERED_BYTES: String(256 * 1024) },
    });
    const run = agent.createRun('你好');
    run.start();
    emitDeltas(run, 96, 'x'.repeat(64 * 1024));
    // 先有两个跟在最新事件后面的订阅，共用一条上游：网关的缓存从这里开始，更早的都要另向上游请求
    const live = await Client.connect(small);
    const shared = await Client.connect(small);
    await live.subscribe('live', `run:${run.id}`, run.events.length);
    await shared.subscribe('live', `run:${run.id}`, run.events.length);
    const late: { client: Client; from: number }[] = [];
    for (const from of [0, 2]) {
      const client = await Client.connect(small);
      await client.subscribe('late', `run:${run.id}`, from);
      client.ws.pause();
      late.push({ client, from });
    }
    // 比缓存（4 个）多：补发停下的位置和实时事件之间，缓存接不上
    emitDeltas(run, 12);
    if (ends) run.complete('好');
    await live.waitSeq('live', run.events.length);
    // 每个订阅各开一条上游时，没有「从补发改接共用的缓存」这一步，下面检查的衔接处并不存在
    const requests = eventRequests(agent, run.id).length;
    if (requests !== 3) {
      fail(
        '跟在最新事件后面的订阅共用一条上游，比缓存早的各自另向上游请求一次来补发',
        '上游的事件流共被请求 3 次（共用的一次、两个补发各一次）',
        `${requests} 次`,
      );
    }

    for (const { client } of late) client.ws.resume();
    if (!ends) {
      for (const { client } of late) await client.waitSeq('late', run.events.length, 15_000);
      emitDeltas(run, 2);
      run.complete('好');
    }
    const last = run.events.length;
    for (const { client, from } of late) {
      const end = await client.waitEnd('late', 15_000);
      expectContiguous(client.eventsOf('late'), from + 1, last, `last_seq 为 ${from} 的订阅 `);
      if (end.type !== 'unsubscribed' || end['reason'] !== 'ended') {
        fail(
          '补发完、任务也结束了：正常结束订阅，不要求重新订阅',
          'unsubscribed ended',
          short(end),
        );
      }
    }
  });

  test('上游断线：网关带 Last-Event-ID 重连，客户端收到的事件连续、不重复；连续失败超过 UPSTREAM_MAX_RETRIES 次，订阅收到 unsubscribed（upstream_unavailable）', async () => {
    const run = agent.createRun('你好');
    const client = await Client.connect(gateway);
    await client.subscribe('s', `run:${run.id}`);
    run.cutAfter(3);
    run.start();
    emitDeltas(run, 5);
    expectContiguous(await client.waitSeq('s', 6), 1, 6, '上游断线前后 ');
    const cursors = eventRequests(agent, run.id).map((item) => item.headers['last-event-id']);
    if (!cursors.includes('3'))
      fail('重连上游时带上已收到的最后序号', 'Last-Event-ID: 3', cursors.join('、'));

    // 重连一直失败：连续失败超过 UPSTREAM_MAX_RETRIES（2）次就放弃，告诉每个订阅上游不可用
    const failing = await startUpstream();
    const strict = await startGateway({
      upstreamUrl: failing.url,
      env: { UPSTREAM_MAX_RETRIES: '2' },
    });
    const doomed = failing.createRun('你好');
    const watcher = await Client.connect(strict);
    await watcher.subscribe('s', `run:${doomed.id}`);
    failing.respondNext('events', { status: 503, times: 100 });
    doomed.cutAfter(1);
    doomed.start();
    const end = await watcher.waitEnd('s');
    if (
      end.type !== 'unsubscribed' ||
      end['reason'] !== 'upstream_unavailable' ||
      end['last_seq'] !== 1
    ) {
      fail(
        '上游断线后重连一直返回 503：重试超过 UPSTREAM_MAX_RETRIES 次后结束订阅',
        'unsubscribed，reason 为 upstream_unavailable，last_seq 1',
        short(end),
      );
    }
  });

  test('上游重复投递、序号有缺口：客户端收到的事件仍然连续、不重复', async () => {
    const run = agent.createRun('你好');
    const client = await Client.connect(gateway);
    await client.subscribe('s', `run:${run.id}`);
    run.start();
    emitDeltas(run, 2);
    await client.waitSeq('s', 3);
    run.redeliver(2);
    run.redeliver(3);
    // 5 号只存下、不推给当时的连接：网关先收到 4，再收到 6
    run.skipDelivery(5);
    emitDeltas(run, 4);
    // 4 之后直接来了 6：网关要丢掉这条连接，立即带 Last-Event-ID: 4 重新请求（规格 5.3）
    await waitRequests(
      agent,
      run.id,
      2,
      '上游跳号（收到 4 之后直接是 6）时，网关应当丢掉这条连接，立即带 Last-Event-ID: 4 重连，由上游补发 5',
      client,
      's',
    );
    expectContiguous(await client.waitSeq('s', 7), 1, 7, '上游重复、跳号之后 ');
  });

  test('上游断线重连期间来了新订阅：新订阅收到完整的事件，上游只重连一次', async () => {
    // 自己的上游和网关：网关没有重连时，下面排的延迟不能留给后面的用例
    const own = await startUpstream();
    const gateway = await startGateway({ upstreamUrl: own.url });
    const run = own.createRun('你好');
    const early = await Client.connect(gateway);
    await early.subscribe('s', `run:${run.id}`);
    // 断线后的那次重连让上游晚 2 秒才回应，新订阅一定落在重连期间
    own.respondNext('events', { delayMs: 2000 });
    run.cutAfter(3);
    run.start();
    emitDeltas(run, 2);
    await early.waitSeq('s', 3);
    await waitRequests(own, run.id, 2, '上游断线后网关应当重连，不能直接结束订阅', early, 's');
    const late = await Client.connect(gateway);
    await late.subscribe('s', `run:${run.id}`);
    emitDeltas(run, 3);
    expectContiguous(await late.waitSeq('s', 6, 10_000), 1, 6, '重连期间订阅的 ');
    expectContiguous(await early.waitSeq('s', 6, 10_000), 1, 6, '原来的订阅 ');
    const requests = eventRequests(own, run.id).length;
    if (requests !== 2)
      fail(
        '重连期间的新订阅等这次重连，不另开上游连接',
        '上游的事件流共被请求 2 次',
        `${requests} 次`,
      );
  });

  test('游标的边界：last_seq 超过任务的最后序号回 invalid_cursor；任务已结束且 last_seq 等于最后序号，回 subscribed 后紧接 unsubscribed（ended）', async () => {
    const run = agent.createRun('你好');
    run.start();
    emitDeltas(run, 2);
    const client = await Client.connect(gateway);
    const fresh = await client.subscribeExpectingError('far', `run:${run.id}`, 5);
    if (fresh.type !== 'error' || fresh['code'] !== 'invalid_cursor') {
      fail(
        '任务只有 3 个事件，last_seq 为 5 时回 invalid_cursor',
        'error invalid_cursor',
        short(fresh),
      );
    }
    // 上面那次打开上游失败了，同一任务新的订阅要照常建立
    try {
      await client.subscribe('live', `run:${run.id}`);
    } catch (error) {
      if (!(error instanceof Failure) || !error.message.startsWith('等了')) throw error;
      fail(
        '同一任务上一次打开上游失败了（回了 invalid_cursor），之后的订阅一直没有回应：第一次打开失败后要把这条 RunFeed 处理掉（dispose，或者回到「还没打开」），见第 3 步「容易漏的地方」',
        `订阅 run:${run.id} 后收到 subscribed`,
        `${WAIT_MS / 1000} 秒内没有回应，最近收到的消息：${client.recent()}`,
      );
    }
    await client.waitSeq('live', 3);
    run.complete('好');
    await client.waitEnd('live');
    const last = run.events.length;
    await client.subscribe('done', `run:${run.id}`, last);
    const end = await client.waitEnd('done');
    if (
      end.type !== 'unsubscribed' ||
      end['reason'] !== 'ended' ||
      end['last_seq'] !== last ||
      client.eventsOf('done').length > 0
    ) {
      fail(
        '任务已经结束、last_seq 就是最后序号：没有事件可发，直接结束',
        `unsubscribed ended，last_seq ${last}`,
        short(end),
      );
    }
  });

  test('会话带 last_seq 订阅：只补发序号更大的 run.created；last_seq 超过任务数回 invalid_cursor', async () => {
    const first = agent.createRun('一');
    for (const input of ['二', '三']) agent.createRun(input, first.sessionId);
    const client = await Client.connect(gateway);
    await client.subscribe('s', `session:${first.sessionId}`, 2);
    await client.until(
      () => client.of('s').find((message) => message.type === 'presence'),
      '订阅会话后收到 presence',
    );
    const events = client.eventsOf('s');
    expectContiguous(events, 3, 3, '带 last_seq 2 订阅会话 ');
    if (events[0]?.data['input'] !== '三')
      fail('序号 3 是会话里的第三个任务', 'input 为「三」', short(events[0]));
    const reply = await client.subscribeExpectingError('far', `session:${first.sessionId}`, 4);
    if (reply.type !== 'error' || reply['code'] !== 'invalid_cursor') {
      fail(
        '会话里只有 3 个任务，last_seq 为 4 时回 invalid_cursor',
        'error invalid_cursor',
        short(reply),
      );
    }
  });
});
