// 五种步骤怎么执行。练习里不用改这个文件。
import type { Values } from '../shared/contract.ts';
import { casesOf, type Params, type StepKind } from '../shared/workflow.ts';

// #region executor
/** 执行一个步骤时手里有什么 */
export type Job = {
  params: Params;
  /** 输入端口编号 → 数据。没有输入端口的步骤，收到的是这次运行的输入 */
  inputs: Values;
  /** 重试多少次都相同。要改变外面的东西时交给对方，对方认得出是同一件事 */
  key: string;
  /** 被取消或者超时的时候会中止 */
  signal: AbortSignal;
  log: (text: string) => void;
};

/** 一种步骤怎么执行。返回输出端口编号 → 数据 */
export type Executor = {
  run: (job: Job) => Promise<Values>;
  seconds: number; // 一次最多等多久
  attempts: number; // 暂时连不上时，一共试几次
};
export type Executors = Record<StepKind, Executor>;

/** 知道原因的失败。again 说明原因是暂时的，值得自动再试一次 */
export class StepError extends Error {
  readonly code: string;
  readonly again: boolean;

  constructor(code: string, message: string, { again = false } = {}) {
    super(message);
    this.code = code;
    this.again = again;
  }
}
// #endregion executor

/** 等一会儿。中止了就马上报错，不等到点 */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}

function text(params: Params, name: string): string {
  const value = params[name];
  return typeof value === 'object' ? '' : String(value);
}

type Citation = { clause: string; city: string; amount: number };

// #region choose
/** 条件分支：按字段的值选一个出口，把收到的内容原样送出去 */
export function choose(params: Params, value: Values): Values {
  const field = text(params, 'field');
  const chosen = casesOf(params).find((item) => item.id === value[field]);
  if (!chosen)
    throw new StepError('no_such_case', `「${field}」是 ${String(value[field])}，没有这个分支`);
  return { [`case:${chosen.id}`]: value };
}
// #endregion choose

/** pace 是步骤里每停一次的毫秒数。演示时放慢，好看清楚过程 */
export function createExecutors(pace = 600): Executors {
  /** 演示失败用：城市填「外星」，第一次查不到，重试时就查到了 */
  const failedOnce = new Set<string>();
  return {
    policy: {
      seconds: 30,
      attempts: 2,
      run: async ({ params, inputs, signal, log }) => {
        log(`打开制度 ${text(params, 'documentId')}`);
        await sleep(pace, signal);
        return { citation: { clause: '第 4.2 条：住宿标准', ...inputs } };
      },
    },
    // #region region-executor
    region: {
      seconds: 30,
      attempts: 2,
      run: async ({ params, inputs, key, signal, log }) => {
        const citation = inputs['citation'] as Citation;
        log(`查 ${citation.city} 属于哪个地区`);
        await sleep(pace * 2, signal);
        if (citation.city === '外星' && !failedOnce.has(key)) {
          failedOnce.add(key);
          throw new StepError('unknown_city', `地区表里没有「${citation.city}」`);
        }
        const region = text(params, 'region');
        return { citation, decision: { result: 'c1', text: `${citation.city}适用${region}标准` } };
      },
    },
    // #endregion region-executor
    amount: {
      seconds: 30,
      attempts: 2,
      run: async ({ params, inputs, signal, log }) => {
        const { amount } = inputs['citation'] as Citation;
        const limit = Number(params['limit']);
        log(`上限 ${limit} 元，实际 ${amount} 元`);
        await sleep(pace * 3, signal);
        const over = amount > limit;
        const conclusion = over ? `每晚超出 ${amount - limit} 元` : '没有超出上限';
        return { decision: { result: over ? 'c1' : 'c2', text: conclusion } };
      },
    },
    branch: {
      seconds: 30,
      attempts: 1,
      run: ({ params, inputs }) => Promise.resolve(choose(params, inputs['value'] as Values)),
    },
    // #region draft-executor
    draft: {
      seconds: 60,
      attempts: 1,
      run: async ({ params, inputs, signal, log }) => {
        const reasons = (inputs['decision'] as { text: string }[]).map(({ text }) => text);
        const material = inputs['material'] as { text: string } | undefined;
        const lines = [`【${text(params, 'title')}】`, ...reasons];
        if (material) lines.push(material.text);
        // 模型是一段一段写出来的，每写出一段就记一行日志
        for (const line of lines) {
          await sleep(pace, signal);
          log(line);
        }
        return { review: { result: 'c1', text: lines.join('\n') } };
      },
    },
    // #endregion draft-executor
  };
}
