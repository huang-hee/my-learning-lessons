// 断线续传时，「补发已落库的事件」和「转发实时事件」怎样衔接才能不重不漏。
// 在课程目录 lessons/stage-2/2-19-agent-core-node 下运行：node examples/replay-and-live.ts
//
// 先后顺序是固定的，不依赖真实时间：连接前已有事件 1～3；连接开始后、异步查库读数据之前写入 4；
// 读完数据、结果回到调用方之前写入 5；连接建立后再写入 6、7。

interface Event {
  seq: number;
}
type Listener = (event: Event) => void;

/** 让出一轮：等所有已排队的 Promise 回调执行完。只用来推进下面的固定步骤，不涉及计时器。 */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** 一道闸门：异步查库在这里停住，直到驱动代码打开它。 */
class Gate {
  private open: () => void = () => {};
  readonly passed = new Promise<void>((resolve) => (this.open = resolve));

  async release(): Promise<void> {
    this.open();
    await settle();
  }
}

// region log
/** 事件表加事件总线：append 先写入数组（落库），再通知订阅者（推送）。 */
class EventLog {
  private readonly rows: Event[] = [];
  private readonly listeners = new Set<Listener>();
  /** 异步查库的两个停顿点：读数据之前、结果回到调用方之前。 */
  readonly beforeRead = new Gate();
  readonly beforeReturn = new Gate();

  append(): void {
    const event = { seq: this.rows.length + 1 };
    this.rows.push(event);
    for (const listener of this.listeners) listener(event);
  }

  subscribe(listener: Listener): void {
    this.listeners.add(listener);
  }

  /** 同步查库：和 node:sqlite 一样，调用返回时结果已经在手里。 */
  listAfter(seq: number): Event[] {
    return this.rows.filter((event) => event.seq > seq);
  }

  /** 异步查库：模拟走网络或线程池的驱动，读数据和拿到结果之间，别的代码都可能执行。 */
  async listAfterAsync(seq: number): Promise<Event[]> {
    await this.beforeRead.passed;
    const rows = this.listAfter(seq);
    await this.beforeReturn.passed;
    return rows;
  }
}
// endregion log

// region strategies
type Connect = (log: EventLog, send: Listener) => void | Promise<void>;

/** 先查库再订阅，中间没有 await，所以没漏；发送时要等客户端读走数据，就成了下面那种。 */
const replayThenSubscribeSync: Connect = (log, send) => {
  for (const event of log.listAfter(0)) send(event);
  log.subscribe(send);
};

/** 先查库再订阅，查库要 await：查库之后、订阅之前写入的事件两边都拿不到。 */
const replayThenSubscribeAsync: Connect = async (log, send) => {
  for (const event of await log.listAfterAsync(0)) send(event);
  log.subscribe(send);
};

/** 先订阅，查库期间收到的实时事件攒着，但不按序号去重。 */
const subscribeThenReplayNoDedupe: Connect = async (log, send) => {
  let replaying = true;
  const buffered: Event[] = [];
  log.subscribe((event) => (replaying ? buffered.push(event) : send(event)));
  for (const event of await log.listAfterAsync(0)) send(event);
  replaying = false;
  for (const event of buffered) send(event);
};

/** 参考实现的写法：先订阅、攒着、补发完再处理攒下的，只发序号大于已发送序号的事件。 */
const subscribeThenReplay: Connect = async (log, send) => {
  let lastSent = 0;
  let replaying = true;
  const buffered: Event[] = [];
  const sendOnce = (event: Event) => {
    if (event.seq <= lastSent) return;
    send(event);
    lastSent = event.seq;
  };
  log.subscribe((event) => (replaying ? buffered.push(event) : sendOnce(event)));
  for (const event of await log.listAfterAsync(0)) sendOnce(event);
  replaying = false;
  for (const event of buffered) sendOnce(event);
};
// endregion strategies

// region run
async function receive(connect: Connect): Promise<number[]> {
  const log = new EventLog();
  for (let index = 0; index < 3; index += 1) log.append();
  const received: number[] = [];
  const connecting = connect(log, (event) => received.push(event.seq));
  await settle();
  log.append(); // 4：连接开始后、读数据之前
  await log.beforeRead.release();
  log.append(); // 5：读完数据、结果回来之前
  await log.beforeReturn.release();
  await connecting;
  log.append(); // 6、7：连接建立之后
  log.append();
  return received;
}

function describe(received: number[]): string {
  const missing = [1, 2, 3, 4, 5, 6, 7].filter((seq) => !received.includes(seq));
  const duplicated = received.filter((seq, index) => received.indexOf(seq) !== index);
  const problems = [
    missing.length > 0 ? `漏了 ${missing.join('、')}` : '',
    duplicated.length > 0 ? `重复了 ${duplicated.join('、')}` : '',
  ].filter(Boolean);
  return `${received.join(' ')}（${problems.length > 0 ? problems.join('，') : '不重不漏'}）`;
}

const cases: [string, Connect][] = [
  ['① 同步查库，先查库再订阅', replayThenSubscribeSync],
  ['② 异步查库，先查库再订阅', replayThenSubscribeAsync],
  ['③ 异步查库，先订阅再查库，不去重', subscribeThenReplayNoDedupe],
  ['④ 异步查库，先订阅再查库，按序号去重', subscribeThenReplay],
];
for (const [name, connect] of cases) {
  console.log(`${name}：收到 ${describe(await receive(connect))}`);
}
// endregion run
