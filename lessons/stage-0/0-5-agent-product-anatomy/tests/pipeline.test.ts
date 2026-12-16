import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import type * as PipelineModule from '../solution/src/pipeline.ts';
import {
  CARRIES,
  EVENT_TYPES,
  NODES,
  type Carries,
  type EventType,
  type Hop,
  type NodeId,
} from '../solution/src/vocabulary.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { pipeline } = (await import(join(target, 'src', 'pipeline.ts'))) as typeof PipelineModule;

type Step = Hop & { index: number };

/** 按「说明、期望、实际」三段抛出，判题输出会分开显示 */
function fail(message: string, expected: string, actual: string): never {
  throw new Error(`${message}\n期望：${expected}\n实际：${actual}`);
}

/** 用 pipeline.ts 里的写法显示一步，方便对照着找 */
function show(step: Step): string {
  const event = step.carries === 'event' ? `, event: '${step.event}'` : '';
  return `第 ${step.index + 1} 条 { from: '${step.from}', to: '${step.to}', carries: '${step.carries}'${event} }`;
}

/** 类型检查拦不住 as 之类的写法，判题前再核对一遍每一步都用的是 vocabulary.ts 里的词 */
function steps(): Step[] {
  if (!Array.isArray(pipeline) || pipeline.length === 0) {
    fail('pipeline 应该是按先后排列的数组，每一项是一次传递', '非空数组', JSON.stringify(pipeline));
  }
  return pipeline.map((hop, index) => {
    const known = (value: unknown, table: object) =>
      typeof value === 'string' && Object.hasOwn(table, value);
    const bad =
      !known(hop.from, NODES) ||
      !known(hop.to, NODES) ||
      !known(hop.carries, CARRIES) ||
      (hop.carries === 'event' && !EVENT_TYPES.includes(hop.event));
    if (bad) {
      fail(
        `第 ${index + 1} 条用了 vocabulary.ts 里没有的词：from、to 从 NODES 里选，carries 从 CARRIES 里选，carries 为 'event' 时 event 从 EVENT_TYPES 里选`,
        '都是 vocabulary.ts 里的词',
        JSON.stringify(hop),
      );
    }
    return { ...hop, index };
  });
}

function isHop(step: Step, from: NodeId, to: NodeId, carries?: Carries, event?: EventType) {
  return (
    step.from === from &&
    step.to === to &&
    (carries === undefined || step.carries === carries) &&
    (event === undefined || (step.carries === 'event' && step.event === event))
  );
}

test('用户的输入经过界面送出，回复经过界面回到用户面前', () => {
  const all = steps();
  const input = all.find((step) => isHop(step, 'user', 'web', 'input'));
  if (!input) {
    fail('链路要从用户把问题交给界面开始', "{ from: 'user', to: 'web', carries: 'input' }", '没有');
  }
  const back = all.find(
    (step) => step.index > input.index && isHop(step, 'web', 'user', 'display'),
  );
  if (!back) {
    fail(
      '用户提问之后，回复要由界面显示给用户，这一圈才算闭合',
      "提问之后有 { from: 'web', to: 'user', carries: 'display' }",
      '没有',
    );
  }
  const other = all.find(
    (step) =>
      (step.from === 'user' && step.to !== 'web') || (step.to === 'user' && step.from !== 'web'),
  );
  if (other) {
    fail(
      '用户只和界面打交道：问题和决定都交给界面，回复和确认卡片也都由界面显示',
      "和 'user' 相连的另一端都是 'web'",
      show(other),
    );
  }
});

test('浏览器不直接连模型，由 Agent 服务转发', () => {
  const all = steps();
  const direct = all.find((step) => isHop(step, 'web', 'model') || isHop(step, 'model', 'web'));
  if (direct) {
    fail(
      '浏览器直接请求模型，API Key 就得放进页面，打开开发者工具就能看到。界面只和 Agent 服务通信',
      "'web' 和 'model' 之间没有直接的连线",
      show(direct),
    );
  }
  if (!all.some((step) => isHop(step, 'web', 'agent'))) {
    fail('界面要把任务交给 Agent 服务', "有 { from: 'web', to: 'agent', … }", '没有');
  }
  if (!all.some((step) => isHop(step, 'agent', 'model', 'model-request'))) {
    fail(
      '模型由 Agent 服务去请求',
      "有 { from: 'agent', to: 'model', carries: 'model-request' }",
      '没有',
    );
  }
});

test('模型只提出要调用的工具，由 Agent 服务执行，结果再交回模型', () => {
  const all = steps();
  const wrong = all.find((step) => step.to === 'tools' && step.from !== 'agent');
  if (wrong) {
    fail(
      '模型只在回复里说明要调用哪个工具、带什么参数，真正执行工具的是 Agent 服务',
      "连到 'tools' 的只有 'agent'",
      show(wrong),
    );
  }
  const call = all.find((step) => isHop(step, 'agent', 'tools', 'tool-call'));
  if (!call) {
    fail(
      '这次任务要调用工具 save_note，链路里要有执行工具的一步',
      "{ from: 'agent', to: 'tools', carries: 'tool-call' }",
      '没有',
    );
  }
  if (
    !all.some((step) => step.index < call.index && isHop(step, 'model', 'agent', 'model-reply'))
  ) {
    fail(
      '执行工具之前，要先有模型的回复提出这次调用',
      "执行工具之前有 { from: 'model', to: 'agent', carries: 'model-reply' }",
      `${show(call)} 之前没有`,
    );
  }
  const result = all.find(
    (step) => step.index > call.index && isHop(step, 'tools', 'agent', 'tool-result'),
  );
  if (!result) {
    fail(
      '工具的结果要交回 Agent 服务',
      "执行工具之后有 { from: 'tools', to: 'agent', carries: 'tool-result' }",
      '没有',
    );
  }
  if (
    !all.some((step) => step.index > result.index && isHop(step, 'agent', 'model', 'model-request'))
  ) {
    fail(
      '拿到工具结果后要再请求一次模型，模型看到结果才能给出最后的回复',
      "工具结果之后有 { from: 'agent', to: 'model', carries: 'model-request' }",
      '没有',
    );
  }
});

test('需要确认的工具，用户批准之后才执行', () => {
  const all = steps();
  const after = (from: number, predicate: (step: Step) => boolean) =>
    all.find((step) => step.index > from && predicate(step));
  const required = all.find((step) =>
    isHop(step, 'agent', 'web', 'event', 'tool.approval_required'),
  );
  if (!required) {
    fail(
      'save_note 需要确认：Agent 服务推送 tool.approval_required，界面据此显示确认卡片',
      "{ from: 'agent', to: 'web', carries: 'event', event: 'tool.approval_required' }",
      '没有',
    );
  }
  const chain: [string, (step: Step) => boolean][] = [
    [
      "界面把确认卡片显示给用户：{ from: 'web', to: 'user', carries: 'display' }",
      (step) => isHop(step, 'web', 'user', 'display'),
    ],
    [
      "用户做出决定：{ from: 'user', to: 'web', carries: 'decision' }",
      (step) => isHop(step, 'user', 'web', 'decision'),
    ],
    [
      "界面把决定交给服务：{ from: 'web', to: 'agent', carries: 'approval' }",
      (step) => isHop(step, 'web', 'agent', 'approval'),
    ],
  ];
  let last = required.index;
  for (const [expected, predicate] of chain) {
    const found = after(last, predicate);
    if (!found) {
      fail(
        `推送 tool.approval_required 之后，要依次经过：显示确认卡片、用户决定、提交决定。缺了这一步，或者顺序不对`,
        `第 ${last + 1} 条之后有 ${expected}`,
        '没有',
      );
    }
    last = found.index;
  }
  const early = all.find(
    (step) => step.index > required.index && step.index < last && step.to === 'tools',
  );
  if (early) {
    fail('用户还没批准，工具就执行了', `工具在第 ${last + 1} 条提交决定之后才执行`, show(early));
  }
  if (!after(last, (step) => isHop(step, 'agent', 'tools', 'tool-call'))) {
    fail(
      '用户批准后，由 Agent 服务执行工具',
      `第 ${last + 1} 条之后有 { from: 'agent', to: 'tools', carries: 'tool-call' }`,
      '没有',
    );
  }
});

test('每个任务事件先写入数据库，再推送给界面', () => {
  const all = steps();
  const pushes = all.filter((step) => step.to === 'web' && step.carries === 'event');
  // 界面自己从浏览器存储里读，不算服务的推送，由「断线重连」那一条判断对不对
  const fromService = pushes.filter((step) => step.from !== 'browser-storage');
  if (fromService.length === 0) {
    fail(
      '界面靠 Agent 服务推送的任务事件看到进展',
      "至少有一条 { from: 'agent', to: 'web', carries: 'event', … }",
      '没有',
    );
  }
  const stranger = fromService.find((step) => step.from !== 'agent');
  if (stranger) fail('任务事件由 Agent 服务推送给界面', "from 是 'agent'", show(stranger));
  for (const push of fromService) {
    const event = push.carries === 'event' ? push.event : undefined;
    const written = all.some(
      (step) => step.index < push.index && isHop(step, 'agent', 'store', 'event', event),
    );
    if (!written) {
      fail(
        `推送 ${event} 之前没有把它写入数据库。先推送后写入，服务在这两步之间崩溃的话，界面看到过的事件就再也查不到，断线重连也补不回来`,
        `这一条之前有 { from: 'agent', to: 'store', carries: 'event', event: '${event}' }`,
        show(push),
      );
    }
  }
});

test('断线重连后，从数据库补发没收到的事件', () => {
  const all = steps();
  const reconnect = all.find((step) => isHop(step, 'web', 'agent', 'reconnect'));
  if (!reconnect) {
    fail(
      '界面断线后要重新连接，并告诉服务收到的最后一个序号',
      "{ from: 'web', to: 'agent', carries: 'reconnect' }",
      '没有',
    );
  }
  // 重连之前写入数据库、却没推送给界面的事件：断线期间服务照常执行，只是推送不出去
  const count = (predicate: (step: Step) => boolean, event: EventType) =>
    all.filter(
      (step) =>
        step.index < reconnect.index &&
        step.carries === 'event' &&
        step.event === event &&
        predicate(step),
    ).length;
  const missed = EVENT_TYPES.filter(
    (event) =>
      count((step) => isHop(step, 'agent', 'store'), event) >
      count((step) => isHop(step, 'agent', 'web'), event),
  );
  if (missed.length === 0) {
    fail(
      '要描述断线：重连之前，有写入了数据库、却没推送给界面的事件',
      "重连之前有只写入 { from: 'agent', to: 'store', … }、没有对应推送的事件",
      '重连之前写入的事件都推送过了',
    );
  }
  for (const event of missed) {
    const read = all.find(
      (step) => step.index > reconnect.index && isHop(step, 'store', 'agent', 'event', event),
    );
    if (!read) {
      const elsewhere = all.find(
        (step) =>
          step.index > reconnect.index &&
          step.to === 'web' &&
          step.carries === 'event' &&
          step.event === event,
      );
      fail(
        `断线期间的 ${event} 界面从没收到过，浏览器的本地存储里没有它，模型也不记得它，只有数据库里有。补发要从数据库读出来`,
        `重连之后有 { from: 'store', to: 'agent', carries: 'event', event: '${event}' }`,
        elsewhere ? show(elsewhere) : '没有',
      );
    }
    if (
      !all.some((step) => step.index > read.index && isHop(step, 'agent', 'web', 'event', event))
    ) {
      fail(
        `从数据库读出的 ${event} 要推送给界面`,
        `第 ${read.index + 1} 条之后有 { from: 'agent', to: 'web', carries: 'event', event: '${event}' }`,
        '没有',
      );
    }
  }
});
