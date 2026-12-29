import { applyEvent } from '../shared/apply.ts';
import {
  isEnded,
  type EventData,
  type EventType,
  type Problem,
  type Run,
  type RunEvent,
  type Values,
} from '../shared/contract.ts';
import type { DocumentNode, FlowDocument } from '../shared/document.ts';
import { sortByFlow } from '../shared/rules.ts';
import { definitionOf, type StepKind } from '../shared/workflow.ts';
import { StepError, type Executors } from './nodes.ts';

type Options = {
  /** 要执行的运行，状态是 queued */
  run: Run;
  /** 运行绑定的那一版定义，发布时已经检查过 */
  graph: FlowDocument;
  executors: Executors;
  /** 同时最多执行几个步骤 */
  limit: number;
  /** 事件存下来、推出去。run 是事件之后的状态 */
  emit: (event: RunEvent, run: Run) => void;
  log: (nodeId: string, text: string) => void;
};
export type Engine = {
  cancel: () => void;
  /** 到了终态就完成，不会失败 */
  done: Promise<void>;
};

/** 第 2 步：上游还没有结论就 wait；有个端口接了线却一份数据也没有就 skip；否则返回各端口的数据 */
export function readInputs(run: Run, graph: FlowDocument, node: DocumentNode) {
  // 现在有什么收什么
  const ports = definitionOf(node.kind as StepKind).inputs;
  if (ports.length === 0) return run.input;
  const inputs: Record<string, unknown> = {};
  for (const port of ports) {
    const values = graph.edges
      .filter((edge) => edge.target === node.id && edge.targetHandle === port.id)
      .map((edge) => run.nodes[edge.source]!.outputs[edge.sourceHandle])
      .filter((value) => value !== undefined);
    if (port.many || values.length > 0) inputs[port.id] = port.many ? values : values[0];
  }
  return inputs;
}

/** 步骤送出的端口要和登记的一致，不一致时下游会悄悄跳过，所以要报错 */
function checkOutputs(node: DocumentNode, outputs: Values) {
  const kind = node.kind as StepKind;
  const ports = definitionOf(kind)
    .outputs(node.params)
    .map((port) => port.id);
  const sent = Object.keys(outputs);
  const right =
    sent.every((id) => ports.includes(id)) &&
    sent.length === (kind === 'branch' ? 1 : ports.length);
  if (!right)
    throw new Error(`${node.id} 应该送出 ${ports.join('、')}，送出的是 ${sent.join('、')}`);
}

/** 步骤抛出的错误 → 记在步骤上的错误，和值不值得自动再试 */
function problemOf(error: unknown): { error: Problem; again: boolean } {
  if (error instanceof StepError)
    return { error: { code: error.code, message: error.message }, again: error.again };
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError')
    return { error: { code: 'unavailable', message: '没有按时回应' }, again: true };
  if (name === 'AbortError')
    return { error: { code: 'aborted', message: '步骤中途停下了' }, again: false };
  console.error(error);
  return { error: { code: 'internal_error', message: '步骤的代码出错，详情见日志' }, again: false };
}

export function startEngine({ graph, executors, emit, log, ...options }: Options): Engine {
  let { run } = options;
  let broken = false; // 连终态也存不下来
  const isOver = () => broken || isEnded(run);
  const stopping = new AbortController();
  const finished = Promise.withResolvers<void>();

  /** 唯一改状态的地方。先算出新状态，事件存下来了才换上 */
  function publish<Type extends EventType>(type: Type, data: EventData[Type]) {
    const at = new Date().toISOString();
    const event = { seq: run.last_seq + 1, run_id: run.id, type, at, data } as RunEvent;
    const next = applyEvent(run, event);
    emit(event, next);
    run = next;
  }

  function begin() {
    const { workflow_id, workflow_version, input, root_id, retry_of, created_at } = run;
    const identity = { workflow_id, workflow_version, input, root_id, retry_of, created_at };
    publish('run.started', identity);
    // 沿用上一次结果的步骤各补一个事件，不然只看事件的一方不知道它们做完了
    for (const [node_id, { status, inputs, outputs, reused }] of Object.entries(run.nodes)) {
      if (!reused) continue;
      if (status === 'skipped') publish('node.skipped', { node_id, reused: true });
      else publish('node.completed', { node_id, inputs, outputs, reused: true });
    }
  }

  /** 第 2 步：换成 startReady，轮到的步骤同时开始。现在是排好先后，一个一个做 */
  async function runInOrder() {
    const ids = graph.nodes.map((node) => node.id);
    for (const node_id of sortByFlow(ids, graph.edges)) {
      const node = graph.nodes.find(({ id }) => id === node_id)!;
      const inputs = readInputs(run, graph, node);
      guard(() => publish('node.started', { node_id, inputs, attempt: 1 }));
      await execute(node, inputs);
      if (isOver() || run.nodes[node_id]!.status === 'failed') break;
    }
    if (!isOver()) guard(finish);
  }

  /** 执行一个已经发过 node.started 的步骤，直到有结果 */
  async function execute(node: DocumentNode, inputs: Values) {
    const node_id = node.id;
    const result = await tryOnce(node, inputs);
    // 第 3 步：暂时的问题再试一次；等结果的时候被取消了，结果就不要了
    guard(() => {
      if ('outputs' in result) publish('node.completed', { node_id, ...result });
      else publish('node.failed', { node_id, error: result.error });
    });
  }

  async function tryOnce(node: DocumentNode, inputs: Values) {
    const { run: work } = executors[node.kind as StepKind];
    const { signal } = stopping;
    try {
      // 第 3 步：每个步骤给一个重试也不变的 key；signal 到时间也要中止；步骤不理会 signal 时不再等它
      const job = {
        params: node.params,
        inputs,
        key: '',
        signal,
        log: (text: string) => log(node.id, text),
      };
      const outputs = await work(job);
      checkOutputs(node, outputs);
      return { outputs };
    } catch (error) {
      return problemOf(error);
    }
  }

  /** 没有步骤在执行了，看看停在哪里 */
  function finish() {
    const nodes = Object.entries(run.nodes);
    const failed = nodes.find(([, { status }]) => status === 'failed');
    if (failed) return end('run.failed', { error: failed[1].error! });
    const left = nodes.filter(([, { status }]) => status === 'pending').map(([id]) => id);
    if (left.length > 0) {
      const message = `一直没有轮到：${left.join('、')}`;
      return end('run.failed', { error: { code: 'internal_error', message } });
    }
    const sources = new Set(graph.edges.map((edge) => edge.source));
    const last = nodes.filter(([id, { status }]) => !sources.has(id) && status === 'completed');
    end('run.completed', {
      output: Object.fromEntries(last.map(([id, node]) => [id, node.outputs])),
    });
  }

  function end<Type extends EventType>(type: Type, data: EventData[Type]) {
    publish(type, data);
    finished.resolve();
  }

  /** 提前结束。第 3 步：没有 error 就是取消；正在执行的步骤要改成取消，还要通知它们停手 */
  function stop(error?: Problem) {
    if (isOver() || !error) return;
    end('run.failed', { error });
  }

  /** 引擎自己出错时也要给个结论，不然页面会一直停在「正在执行」 */
  function guard(work: () => void) {
    try {
      work();
    } catch (error) {
      console.error(error);
      try {
        stop({ code: 'internal_error', message: '执行器出错，详情见日志' });
      } catch (problem) {
        console.error(problem); // 终态也存不下来，存着的还是「正在执行」，等服务重启以后收尾
        broken = true;
        stopping.abort();
        finished.resolve();
      }
    }
  }

  guard(() => {
    begin();
    void runInOrder();
  });
  return { cancel: () => guard(() => stop()), done: finished.promise };
}
