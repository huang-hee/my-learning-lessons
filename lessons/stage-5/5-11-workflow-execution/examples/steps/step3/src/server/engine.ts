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
import { definitionOf, type StepKind } from '../shared/workflow.ts';
import { StepError, type Executors } from './nodes.ts';

// #region options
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
// #endregion options

// #region read-inputs
/** 上游还没有结论就 wait；有个端口接了线却一份数据也没有就 skip；否则返回各端口的数据 */
export function readInputs(run: Run, graph: FlowDocument, node: DocumentNode) {
  const ports = definitionOf(node.kind as StepKind).inputs;
  if (ports.length === 0) return run.input;
  const inputs: Record<string, unknown> = {};
  for (const port of ports) {
    const edges = graph.edges.filter(
      (edge) => edge.target === node.id && edge.targetHandle === port.id,
    );
    const sources = edges.map((edge) => run.nodes[edge.source]!);
    if (sources.some(({ status }) => status !== 'completed' && status !== 'skipped')) return 'wait';
    // 次序和定义里的连线一致，和谁先做完无关
    const values = edges
      .filter((edge, index) => Object.hasOwn(sources[index]!.outputs, edge.sourceHandle))
      .map((edge) => run.nodes[edge.source]!.outputs[edge.sourceHandle]);
    if (values.length > 0) inputs[port.id] = port.many ? values : values[0];
    else if (edges.length > 0) return 'skip';
  }
  return inputs;
}
// #endregion read-inputs

// #region check-outputs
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
// #endregion check-outputs

// #region problem-of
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
// #endregion problem-of

export function startEngine({ graph, executors, limit, emit, log, ...options }: Options): Engine {
  let { run } = options;
  let active = 0;
  let broken = false; // 连终态也存不下来
  const isOver = () => broken || isEnded(run);
  const stopping = new AbortController();
  const finished = Promise.withResolvers<void>();

  // #region publish
  /** 唯一改状态的地方。先算出新状态，事件存下来了才换上 */
  function publish<Type extends EventType>(type: Type, data: EventData[Type]) {
    const at = new Date().toISOString();
    const event = { seq: run.last_seq + 1, run_id: run.id, type, at, data } as RunEvent;
    const next = applyEvent(run, event);
    emit(event, next);
    run = next;
  }
  // #endregion publish

  // #region begin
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
  // #endregion begin

  // #region start-ready
  /** 把轮到的步骤都启动起来 */
  function startReady() {
    for (const node of graph.nodes) {
      const node_id = node.id;
      if (run.nodes[node_id]!.status !== 'pending') continue;
      const inputs = readInputs(run, graph, node);
      if (inputs === 'wait') continue;
      if (inputs === 'skip') {
        publish('node.skipped', { node_id });
        return startReady(); // 它的下游可能也有了结论，从头再看一遍
      }
      if (active >= limit) continue; // 没有位置了，留在 pending，下次再看
      publish('node.started', { node_id, inputs, attempt: 1 });
      active++;
      void step(node, inputs);
    }
  }

  async function step(node: DocumentNode, inputs: Values) {
    await execute(node, inputs);
    active--;
    if (isOver()) return;
    guard(() => {
      const failed = Object.values(run.nodes).some(({ status }) => status === 'failed');
      if (!failed) startReady();
      if (active === 0) finish();
    });
  }
  // #endregion start-ready

  // #region execute
  /** 执行一个已经发过 node.started 的步骤，直到有结果 */
  async function execute(node: DocumentNode, inputs: Values) {
    const node_id = node.id;
    const { attempts } = executors[node.kind as StepKind];
    for (let attempt = 1; ; attempt++) {
      const result = await tryOnce(node, inputs);
      if (isOver()) return; // 等结果的时候被取消了，迟到的结果不要
      let again = false;
      guard(() => {
        if ('outputs' in result) return publish('node.completed', { node_id, ...result });
        const { error } = result;
        if (!result.again || attempt >= attempts) return publish('node.failed', { node_id, error });
        publish('node.retrying', { node_id, error });
        publish('node.started', { node_id, inputs, attempt: attempt + 1 });
        again = true;
      });
      if (!again) return;
    }
  }
  // #endregion execute

  // #region try-once
  async function tryOnce(node: DocumentNode, inputs: Values) {
    const { run: work, seconds } = executors[node.kind as StepKind];
    const signal = AbortSignal.any([stopping.signal, AbortSignal.timeout(seconds * 1000)]);
    // 步骤可能不理会 signal，所以引擎自己也盯着它，不会一直等下去
    const stopped = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
    });
    try {
      const job = {
        params: node.params,
        inputs,
        key: `${run.root_id}:${node.id}`,
        signal,
        log: (text: string) => {
          if (!signal.aborted) log(node.id, text);
        },
      };
      // 套一层 async：步骤当场抛错时 race 也已经接住 stopped，不然超时一到，没人接的拒绝会让进程退出
      const outputs = await Promise.race([(async () => work(job))(), stopped]);
      checkOutputs(node, outputs);
      return { outputs };
    } catch (error) {
      return problemOf(error);
    }
  }
  // #endregion try-once

  // #region finish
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
  // #endregion finish

  // #region stop
  /** 提前结束。做完的和失败的都留着，只把正在执行的改成取消 */
  function stop(error?: Problem) {
    if (isOver()) return;
    for (const [node_id, { status }] of Object.entries(run.nodes))
      if (status === 'running') publish('node.cancelled', { node_id });
    if (error) end('run.failed', { error });
    else end('run.cancelled', {});
    stopping.abort(); // 通知正在执行的步骤停手
  }
  // #endregion stop

  // #region guard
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
  // #endregion guard

  // #region start
  guard(() => {
    begin();
    startReady();
    if (active === 0) finish();
  });
  // #endregion start
  return { cancel: () => guard(() => stop()), done: finished.promise };
}
