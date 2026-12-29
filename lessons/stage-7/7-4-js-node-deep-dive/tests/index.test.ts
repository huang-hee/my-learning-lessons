import { fork } from 'node:child_process';
import { getEventListeners, once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { dirname, join } from 'node:path';
import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import {
  answerLimit,
  eventually,
  fail,
  fetchText,
  noAnswer,
  open,
  startService,
  type Reply,
  type Running,
} from '../dev/harness.ts';
import type { Connection, Deps, Document, LogEntry } from '../solution/src/types.ts';

const lesson = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = process.env['LESSON_TARGET'] ?? join(lesson, 'solution');

async function withService(
  given: Partial<Deps>,
  run: (service: Running) => Promise<void>,
): Promise<void> {
  const service = await startService(target, given);
  try {
    await run(service);
  } finally {
    await service.close();
  }
}

/** 等一件事，等不到时用三段式说明 */
async function within<T>(
  work: Promise<T>,
  what: string,
  expected: string,
  ms = answerLimit(),
): Promise<T> {
  const late = Symbol('late');
  const timer = new AbortController();
  const result = await Promise.race([
    work,
    delay(ms, late, { signal: timer.signal }).catch(() => late),
  ]);
  timer.abort();
  if (result === late) {
    noAnswer();
    fail(what, expected, `${ms / 1000} 秒还没有等到`);
  }
  return result as T;
}

const connectionOf = (query: Connection['query'], close?: Connection['close']) => ({
  connect: () => Promise.resolve({ query, close: close ?? (() => Promise.resolve()) }),
});

const describeLogs = (logs: readonly LogEntry[]) =>
  logs.length === 0 ? '没有日志' : logs.map((entry) => JSON.stringify(entry)).join('；');

test('扫描大量文档时，别的请求仍能及时得到回应，结果不变', { timeout: 60_000 }, async () => {
  const filler = '出差申请先交部门负责人审批，发票在返程后十个工作日内提交。';
  // 字数多，每篇要找的字对就多，搜索才会用上几百毫秒
  const question = '出差申请先交部门负责人审批发票在返程后十个工作日内提交住宿上限';
  const documents: Document[] = Array.from({ length: 6000 }, (_, index) => ({
    id: `doc-${index}`,
    text: filler.repeat(150),
  }));
  documents[4100] = { id: 'doc-b', text: filler.repeat(150) + '住宿上限'.repeat(2) };
  documents[1700] = { id: 'doc-a', text: filler.repeat(150) + '住宿上限'.repeat(5) };
  documents[5200] = { id: 'doc-c', text: filler.repeat(150) + '住宿上限'.repeat(2) };

  await withService({ documents }, async ({ base }) => {
    await fetchText(`${base}/health`);
    let finished = false;
    const startedAt = performance.now();
    const searching = fetchText(`${base}/search?q=${question}`).then((reply) => {
      finished = true;
      return { reply, took: performance.now() - startedAt };
    });
    // 下面的循环先发现问题时，搜索的错误由后面的 await 报出
    searching.catch(() => (finished = true));
    let slowest = 0;
    let answered = 0;
    while (!finished) {
      const asked = performance.now();
      const health = await fetchText(`${base}/health`);
      if (health.body !== 'ok') fail('/health 的回答变了', 'ok', health.body);
      slowest = Math.max(slowest, performance.now() - asked);
      if (!finished) answered += 1;
    }
    const { reply, took } = await searching;
    if (reply.body !== '["doc-a","doc-b","doc-c"]') {
      fail('搜索结果变了', '["doc-a","doc-b","doc-c"]', `${reply.status} ${reply.body}`);
    }
    if (answered < 3 || slowest > took / 2) {
      fail(
        '搜索把主线程占住了，别的请求只能等着',
        '搜索期间 /health 至少答完 3 次，最慢一次不超过搜索时间的一半',
        `搜索用了 ${Math.round(took)} 毫秒，/health 答完 ${answered} 次，最慢一次 ${Math.round(slowest)} 毫秒`,
      );
    }
  });
});

test('审计写入失败时服务不退出，回答照常返回，日志里留下原因', { timeout: 30_000 }, async () => {
  const child = fork(join(lesson, 'dev/audit-host.ts'), [target], {
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => (stderr += String(chunk)));
  const exited = once(child, 'exit').then(([code]) => code as number | null);
  try {
    const started = await Promise.race([once(child, 'message'), exited]);
    if (!Array.isArray(started)) fail('服务没有启动起来', '打印出地址', stderr.slice(0, 400));
    const { base } = (started as [{ base: string }])[0];
    for (const id of ['r-1', 'r-2']) {
      const reply: Reply | string = await fetchText(`${base}/ask?q=住宿上限`, id).catch(
        (error: Error) => error.message,
      );
      if (typeof reply === 'string' || reply.status !== 200 || reply.body !== '答：住宿上限') {
        const how =
          typeof reply === 'string'
            ? reply.split('实际：').at(-1)!
            : `${reply.status} ${reply.body}`;
        fail(`审计写不进去，请求 ${id} 的回答也不对`, '200 答：住宿上限', how);
      }
      const code = await Promise.race([exited, delay(150, 'alive' as const)]);
      if (code !== 'alive') {
        fail(
          '一条审计没写进去，整个服务退出了',
          '服务继续运行，失败由写审计的地方接住',
          `退出码 ${code}。${/Error: .*/.exec(stderr)?.[0] ?? ''}`,
        );
      }
    }
    const answer = once(child, 'message');
    child.send('logs');
    const [{ logs, audits }] = (await answer) as [
      { logs: LogEntry[]; audits: { requestId: string; question: string }[] },
    ];
    for (const id of ['r-1', 'r-2']) {
      const own = audits.filter(({ requestId }) => requestId === id);
      if (own.length !== 1 || own[0]!.question !== '住宿上限') {
        fail(
          `请求 ${id} 没有按要求写审计`,
          '回答以后调用一次 audit，带着编号和问题',
          own.length === 0
            ? '没有调用 audit'
            : own.map((entry) => JSON.stringify(entry)).join('；'),
        );
      }
      if (!logs.some((entry) => entry.requestId === id && entry.error?.includes('审计库连不上'))) {
        fail(
          `请求 ${id} 的审计失败没有记下来`,
          '日志里有它的编号和「审计库连不上」',
          describeLogs(logs),
        );
      }
    }
  } finally {
    child.kill('SIGKILL');
  }
});

test('并发的请求各自记自己的编号，日志不串', { timeout: 30_000 }, async () => {
  const gates = new Map<string, () => void>();
  const query = (question: string) =>
    new Promise<string>((resolve, reject) => {
      gates.set(question, () =>
        question === '丙' ? reject(new Error('上游忙')) : resolve(`答：${question}`),
      );
    });
  await withService(connectionOf(query), async ({ base, logs }) => {
    const ids = { 甲: 'r-1', 乙: 'r-2', 丙: 'r-3' };
    const replies = Object.entries(ids).map(([question, id]) =>
      fetchText(`${base}/ask?q=${question}`, id),
    );
    // 提前判不过时这些请求会被断开，不让它们变成没人处理的错误
    for (const reply of replies) reply.catch(() => {});
    if (!(await eventually(() => gates.size === 3))) {
      fail(
        '三个请求没有同时问上游',
        '互不等待',
        `只问了 ${[...gates.keys()].join('、') || '0 个'}`,
      );
    }
    const waiting = new Set(Object.values(ids));
    const early: LogEntry[] = [];
    for (const question of ['丙', '甲', '乙'] as const) {
      waiting.delete(ids[question]);
      const before = logs.length;
      gates.get(question)?.();
      await delay(20);
      early.push(...logs.slice(before).filter(({ requestId }) => waiting.has(requestId)));
    }
    await within(Promise.all(replies), '上游都答完了，还有请求没得到回答', '三个请求都结束');
    for (const [question, id] of Object.entries(ids)) {
      const own = logs.filter((entry) => entry.requestId === id);
      if (own.length === 0) {
        fail(
          `问「${question}」的请求编号是 ${id}，日志里找不到它`,
          '每个请求的日志写自己的编号',
          describeLogs(logs),
        );
      }
      // question 可以不写，写了就要是这个请求问的
      if (own.some((entry) => entry.question !== undefined && entry.question !== question)) {
        fail(
          `编号 ${id} 问的是「${question}」，日志对不上`,
          `${id} 的日志都写着「${question}」`,
          describeLogs(logs),
        );
      }
    }
    if (early.length > 0) {
      fail(
        '一个请求答完时，日志写成了别的请求的编号',
        '还在等上游的请求没有新日志',
        describeLogs(early),
      );
    }
  });
});

test('客户端断开或服务关闭时，上游查询收到取消，监听器不留下', { timeout: 30_000 }, async () => {
  const shutdown = new AbortController();
  const signals: AbortSignal[] = [];
  let closed = 0;
  const query = (question: string, signal: AbortSignal) => {
    if (question === '马上答') return Promise.resolve('答完了');
    signals.push(signal);
    return new Promise<string>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
    });
  };
  const close = () => {
    closed += 1;
    return Promise.resolve();
  };
  await withService(
    { ...connectionOf(query, close), shutdown: shutdown.signal },
    async ({ base }) => {
      const leaving = new AbortController();
      const abandoned = fetch(`${base}/ask?q=很慢`, { signal: leaving.signal }).catch(() => {});
      if (!(await eventually(() => signals.length === 1))) {
        fail('请求没有问到上游', '调用一次 query', '没有调用');
      }
      leaving.abort();
      await abandoned;
      if (!(await eventually(() => signals[0]!.aborted))) {
        fail('客户端已经走了，上游还在查', '传给 query 的 signal 被取消', '一直没有取消');
      }
      if (!(await eventually(() => closed === 1))) {
        fail('取消以后连接没有归还', 'close 被调用一次', `调用了 ${closed} 次`);
      }

      for (let index = 0; index < 20; index += 1) await fetchText(`${base}/ask?q=马上答`);
      await delay(50);
      const left = getEventListeners(shutdown.signal, 'abort').length;
      if (left > 0) {
        fail('请求都结束了，监听器还挂在 shutdown 上', '0 个', `21 个请求留下 ${left} 个`);
      }

      const waiting = fetchText(`${base}/ask?q=很慢`).catch(() => undefined);
      await eventually(() => signals.length === 2);
      shutdown.abort();
      if (!(await eventually(() => signals[1]?.aborted === true))) {
        fail('服务要关闭了，上游还在查', '传给 query 的 signal 被取消', '一直没有取消');
      }
      await within(waiting, '服务关闭时请求没有结束', '返回失败或断开');
    },
  );
});

test('查询和关闭连接都失败时，先看到查询失败的原因', { timeout: 30_000 }, async () => {
  const query = (question: string) =>
    question === '坏的' ? Promise.reject(new Error('上游超时')) : Promise.resolve('答完了');
  const close = () => Promise.reject(new Error('连接已经断了'));
  await withService(connectionOf(query, close), async ({ base, logs }) => {
    const failed = await fetchText(`${base}/ask?q=坏的`, 'r-1');
    if (failed.status !== 502) fail('查询失败时的状态码不对', '502', String(failed.status));
    const reasons = () =>
      logs.filter(({ requestId }) => requestId === 'r-1').map((entry) => entry.error ?? '');
    if (!reasons().some((error) => error.includes('上游超时'))) {
      fail('查询失败的原因不见了', '日志里有「上游超时」', describeLogs(logs));
    }
    if (!reasons().some((error) => error.includes('连接已经断了'))) {
      fail('连接没关上，没有人知道', '日志里也有「连接已经断了」', describeLogs(logs));
    }
    const answered = await fetchText(`${base}/ask?q=好的`, 'r-2');
    if (answered.status !== 200 || answered.body !== '答完了') {
      fail(
        '已经查到了答案，只因为连接没关上就算失败',
        '200 答完了',
        `${answered.status} ${answered.body}`,
      );
    }
  });
});

// 一行约 6 KB，共约 48 MB，比操作系统替连接缓存的多得多
const ROWS = 8000;
const row = (index: number) => `${index}:${'住'.repeat(2000)}`;

const STALLED_MS = 5000;

/** 一直没有新进展就返回 true。按检查的次数算：电脑忙、进程停顿时次数也不增加，不会误判 */
async function stalled(work: Promise<void>, progress: () => number): Promise<boolean> {
  let finished = false;
  const done = work.finally(() => (finished = true));
  done.catch(() => {});
  let last = -1;
  for (let still = 0; still < STALLED_MS / 50; still += 1) {
    if (finished) {
      await done;
      return false;
    }
    if (progress() !== last) still = 0;
    last = progress();
    await delay(50);
  }
  return true;
}

/** 取数连续半秒没有变化，就算停下来了；取得太多说明没有停 */
async function settled(taken: () => number): Promise<void> {
  let last = -1;
  for (let still = 0; still < 10 && taken() < ROWS; still += 1) {
    if (taken() !== last) still = 0;
    last = taken();
    await delay(50);
  }
}

test('客户端不读时导出停止取数，恢复后内容完整', { timeout: 60_000 }, async () => {
  let taken = 0;
  async function* rows() {
    for (; taken < ROWS; taken += 1) {
      if (taken % 50 === 0) await turn();
      yield row(taken);
    }
  }
  await withService({ rows }, async ({ base }) => {
    const response = await open(`${base}/export`);
    await settled(() => taken);
    if (taken > ROWS / 2) {
      fail(
        '客户端一个字节都没读，数据已经全取进内存了',
        `停在 ${ROWS / 2} 行以内，等客户端读走再接着取`,
        `取了 ${taken} 行，共 ${ROWS} 行`,
      );
    }
    response.setEncoding('utf8');
    let next = 0;
    let rest = '';
    let chunks = 0;
    const reading = (async () => {
      for await (const chunk of response) {
        chunks += 1;
        const lines = (rest + String(chunk)).split('\n');
        rest = lines.pop() ?? '';
        for (const line of lines) {
          if (line !== row(next))
            fail(`第 ${next + 1} 行不对`, row(next).slice(0, 12), line.slice(0, 12));
          next += 1;
        }
      }
    })();
    if (await stalled(reading, () => chunks)) {
      fail(
        '客户端恢复读取以后，导出停住了',
        `${ROWS} 行都发完`,
        `收到 ${next} 行以后，${STALLED_MS / 1000} 秒没有新数据`,
      );
    }
    if (next !== ROWS || rest !== '') fail('导出的内容不完整', `${ROWS} 行`, `${next} 行`);
  });
});

test('导出中途断开，数据源被关闭', { timeout: 30_000 }, async () => {
  const total = 1_000_000;
  let taken = 0;
  let cursorClosed = false;
  async function* rows() {
    try {
      for (; taken < total; taken += 1) {
        await turn();
        yield row(taken);
      }
    } finally {
      cursorClosed = true;
    }
  }
  const situations = [
    {
      when: '客户端读到一半断开',
      reach: (response: IncomingMessage) => once(response, 'data'),
    },
    {
      // 导出这时停下来等 drain，连接断了就不会再有 drain
      when: '客户端一直不读，等导出停下以后断开',
      reach: () => settled(() => taken),
    },
  ];
  await withService({ rows }, async ({ base }) => {
    for (const { when, reach } of situations) {
      taken = 0;
      cursorClosed = false;
      const response = await open(`${base}/export`);
      response.on('error', () => {});
      await within(Promise.resolve(reach(response)), `${when}：没有等到数据`, '导出开始发送');
      const before = taken;
      response.destroy();
      if (!(await eventually(() => cursorClosed))) {
        fail(
          `${when}，数据库游标还开着`,
          'rows() 被结束，finally 执行',
          `已经取了 ${taken} 行，finally 没有执行`,
        );
      }
      // 全部取完，finally 也会执行。取得快的机器上等不到时限就取完了，所以还要看是不是提前结束的
      if (taken === total) {
        fail(
          `${when}，剩下的行还是全取了一遍`,
          '马上结束 rows()，不再取数',
          `断开以后又取了 ${taken - before} 行，取完才停`,
        );
      }
    }
  });
});

test(
  '摘录缓存不拽着整篇原文，同时来的只读一次，失败的不留，最多 200 条',
  { timeout: 60_000 },
  async () => {
    const reads = new Map<string, number>();
    let broken = true;
    const readDocument = async (id: string) => {
      reads.set(id, (reads.get(id) ?? 0) + 1);
      await delay(5);
      if (id === '坏的' && broken) throw new Error('磁盘读错了');
      const whole = Buffer.alloc(64, '.');
      whole.write('住宿每晚最高 650 元', 0);
      return whole;
    };
    const text = '住宿每晚最高 650 元';
    const path = (id: string) => `/snippet?doc=${id}&start=0&end=${Buffer.byteLength(text)}`;
    const total = () => [...reads.values()].reduce((sum, count) => sum + count, 0);

    const child = fork(join(lesson, 'dev/memory-host.ts'), [target], {
      execArgv: ['--expose-gc'],
      env: { ...process.env, ANSWER_LIMIT_MS: String(answerLimit()) },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    let stderr = '';
    child.stderr?.on('data', (chunk) => (stderr += String(chunk)));
    try {
      const result = await within(
        Promise.race([once(child, 'message'), once(child, 'exit').then(() => undefined)]),
        '读十段摘录没有读完',
        '每段都有回答',
        10_000,
      );
      if (result === undefined) {
        fail('读摘录时服务退出了', '每段都有回答', stderr.slice(0, 400) || '进程提前结束');
      }
      const [{ read, kept, problem }] = result as [
        { read: number; kept: number; problem?: string },
      ];
      if (problem !== undefined) throw new Error(problem);
      if (read !== 10) fail('读十篇不同的原文，次数不对', '10 次', `${read} 次`);
      if (kept > 0) {
        fail(
          '缓存里只有几十个字节，整篇原文却放不掉',
          '回收以后原文都不在内存里',
          `10 篇里还留着 ${kept} 篇，每篇 2 MB`,
        );
      }
    } finally {
      child.kill('SIGKILL');
    }

    await withService({ readDocument }, async ({ base }) => {
      const read = async (id: string) => {
        const { status, body } = await fetchText(base + path(id));
        if (status !== 200 || body !== text)
          fail(`「${id}」的摘录不对`, text, `${status} ${body.slice(0, 40)}`);
      };
      await Promise.all([read('甲-0'), read('甲-0'), read('甲-0')]);
      if (reads.get('甲-0') !== 1) {
        fail('三个请求同时要同一段', '原文只读 1 次', `读了 ${reads.get('甲-0')} 次`);
      }
      for (let index = 1; index < 10; index += 1) await read(`甲-${index}`);
      const before = total();
      for (let index = 0; index < 10; index += 1) await read(`甲-${index}`);
      if (total() !== before)
        fail('读过的摘录又去读原文', '直接用缓存', `多读了 ${total() - before} 次`);

      const first = await fetchText(base + path('坏的'));
      broken = false;
      if (first.status === 200) fail('原文没读出来', '返回错误', '返回了 200');
      await read('坏的');

      const names = Array.from({ length: 400 }, (_, index) => `小-${index}`);
      const readAll = async () => {
        for (let from = 0; from < names.length; from += 20) {
          await Promise.all(names.slice(from, from + 20).map(read));
        }
      };
      await readAll();
      const loaded = total();
      await readAll();
      if (total() - loaded < 200) {
        fail(
          '缓存一直在变大',
          '读 400 段不同的摘录，最多留 200 条',
          `至少留下了 ${400 - (total() - loaded)} 条`,
        );
      }
    });
  },
);
