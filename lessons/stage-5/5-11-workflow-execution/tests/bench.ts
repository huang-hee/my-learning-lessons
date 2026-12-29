// 判题用的执行台：步骤什么时候做完、做成什么样，都由判题决定。
import type { NodeStatus, Run, RunEvent, Values } from '../solution/src/shared/contract.ts';
import type { DocumentNode, FlowDocument } from '../solution/src/shared/document.ts';
import type { Executors, Job } from '../solution/src/server/nodes.ts';

export type ServerCode = {
  createRuns: typeof import('../solution/src/server/runs.ts').createRuns;
  StepError: typeof import('../solution/src/server/nodes.ts').StepError;
};

/** 一次正在执行的步骤 */
export type Call = Job & {
  id: string;
  finish: (outputs?: Values) => void;
  fail: (error: Error) => void;
};

// #region graph
type Kind = 'policy' | 'region' | 'amount' | 'draft' | 'branch';

const outputsOf: Record<Exclude<Kind, 'branch'>, string[]> = {
  policy: ['citation'],
  region: ['citation', 'decision'],
  amount: ['decision'],
  draft: ['review'],
};

function paramsOf(kind: Kind, id: string): DocumentNode['params'] {
  if (kind === 'policy') return { documentId: id };
  if (kind === 'region') return { region: id };
  if (kind === 'amount') return { limit: 650 };
  if (kind === 'draft') return { title: id };
  const cases = ['c1', 'c2'].map((name) => ({ id: name, label: name }));
  return { field: 'result', cases };
}

/** 用「编号: 种类」和「起点.端口 > 终点.端口」写一张图 */
export function graphOf(nodes: Record<string, Kind>, links: string[]): FlowDocument {
  return {
    version: 2,
    nodes: Object.entries(nodes).map(([id, kind], index) => ({
      id,
      kind,
      position: { x: index * 300, y: 0 },
      params: paramsOf(kind, id),
    })),
    edges: links.map((text, index) => {
      const [from = '', to = ''] = text.split(' > ');
      const [source = '', sourceHandle = ''] = from.split('.');
      const [target = '', targetHandle = ''] = to.split('.');
      return { id: `link-${index + 1}`, source, sourceHandle, target, targetHandle };
    }),
  };
}
// #endregion graph

const FLOW = 'judge';
export const INPUT = { city: '上海', amount: 820 };

export class Bench {
  readonly runs: ReturnType<ServerCode['createRuns']>;
  /** 每次执行，按开始的先后 */
  readonly calls: Call[] = [];
  /** 同时在执行的步骤最多到过几个 */
  most = 0;
  #active = 0;

  constructor(
    code: ServerCode,
    { limit, seconds = 30 }: { limit?: number; seconds?: number } = {},
  ) {
    const controlled = (kind: Exclude<Kind, 'branch'>, name: string) => ({
      seconds,
      attempts: 2,
      run: (job: Job) => this.#call(kind, job.params[name] as string, job),
    });
    const executors: Executors = {
      policy: controlled('policy', 'documentId'),
      region: controlled('region', 'region'),
      amount: {
        ...controlled('amount', 'limit'),
        run: (job) => this.#call('amount', 'amount', job),
      },
      draft: controlled('draft', 'title'),
      branch: {
        seconds: 30,
        attempts: 1,
        run: ({ inputs }) => {
          const value = inputs['value'] as { result: string };
          return Promise.resolve({ [`case:${value.result}`]: value });
        },
      },
    };
    this.runs = code.createRuns({ executors, ...(limit !== undefined && { limit }) });
  }

  #call(kind: Exclude<Kind, 'branch'>, id: string, job: Job): Promise<Values> {
    this.#active++;
    this.most = Math.max(this.most, this.#active);
    const { promise, resolve, reject } = Promise.withResolvers<Values>();
    const end = () => void this.#active--;
    this.calls.push({
      ...job,
      id,
      finish: (outputs) => {
        end();
        // 没说送出什么，就每个端口送一份写着自己编号的
        const value = { result: 'c1', text: id };
        resolve(outputs ?? Object.fromEntries(outputsOf[kind].map((port) => [port, value])));
      },
      fail: (error) => {
        end();
        reject(error);
      },
    });
    return promise;
  }

  start(graph: FlowDocument): string {
    const { version } = this.runs.publish(FLOW, JSON.stringify(graph));
    return this.runs.start(FLOW, version, INPUT).id;
  }

  /** 让已经能往下走的都走完。没有计时器，转几圈事件循环就够了 */
  async settle() {
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
  }

  /** 编号是 id 的步骤最近一次执行 */
  call(id: string): Call | undefined {
    return this.calls.findLast((item) => item.id === id);
  }

  async finish(id: string, outputs?: Values) {
    const call = this.call(id);
    if (!call) return;
    call.finish(outputs);
    await this.settle();
  }

  async fail(id: string, error: Error) {
    const call = this.call(id);
    if (!call) return;
    call.fail(error);
    await this.settle();
  }

  run(id: string): Run {
    return this.runs.get(id);
  }

  events(id: string): RunEvent[] {
    return this.runs.eventsAfter(id, 0);
  }

  /** 每个步骤的状态 */
  statuses(id: string): Record<string, NodeStatus> {
    const nodes = Object.entries(this.run(id).nodes);
    return Object.fromEntries(nodes.map(([nodeId, node]) => [nodeId, node.status]));
  }
}
