import { readDocument, toDocument, type FlowDocument } from '../shared/document.ts';
import {
  blankNode,
  isEnded,
  type NodeRun,
  type Run,
  type RunEvent,
  type Values,
} from '../shared/contract.ts';
import { findProblems } from '../shared/rules.ts';
import { startEngine, type Engine } from './engine.ts';
import type { Executors } from './nodes.ts';

// #region types
/** 发布出来的一版定义。改了图就发布新的一版，旧的不动 */
export type Version = { workflow_id: string; version: number; graph: FlowDocument };
export type LogLine = { id: number; text: string };

/** 能告诉用户的错误。status 是 HTTP 状态码 */
export class RequestError extends Error {
  readonly status: number;
  readonly problems: readonly string[];

  constructor(status: number, message: string, problems: readonly string[] = []) {
    super(message);
    this.status = status;
    this.problems = problems;
  }
}

/** 一次运行存着的东西。真实项目里 run 和 events 是数据库里的两张表 */
type Saved = {
  run: Run;
  events: RunEvent[];
  logs: Map<string, LogLine[]>;
  engine?: Engine;
  listeners: Set<() => void>;
};
// #endregion types

/** 一个步骤最多留多少行日志 */
export const LOG_LIMIT = 200;

export type Runs = ReturnType<typeof createRuns>;

/** 存在内存里，服务重启就没有了。同时最多执行 limit 个步骤 */
export function createRuns({ executors, limit = 4 }: { executors: Executors; limit?: number }) {
  const versions = new Map<string, Version[]>();
  const saved = new Map<string, Saved>();

  function find(id: string): Saved {
    const found = saved.get(id);
    if (!found) throw new RequestError(404, `没有 ${id} 这次运行`);
    return found;
  }

  function findVersion(workflowId: string, version: number): Version {
    const found = versions.get(workflowId)?.[version - 1];
    if (!found) throw new RequestError(404, `没有 ${workflowId} 的第 ${version} 版定义`);
    return found;
  }

  // #region publish-version
  /** 发布一版定义。没画完的、打不开的都不能发布，返回的版本号从 1 开始 */
  function publish(workflowId: string, text: string): Version {
    const file = readDocument(text);
    if (!file.ok) throw new RequestError(422, '这个文件打不开', [file.message]);
    const problems = [...findProblems(file.nodes, file.edges)].flatMap(([id, found]) =>
      found.map((problem) => (id ? `${id}：${problem}` : problem)),
    );
    if (problems.length > 0) throw new RequestError(422, '还没画完，不能发布', problems);
    const list = versions.get(workflowId) ?? [];
    const graph = toDocument(file.nodes, file.edges);
    const version = { workflow_id: workflowId, version: list.length + 1, graph };
    versions.set(workflowId, [...list, version]);
    return version;
  }
  // #endregion publish-version

  // #region launch
  /** 存下一次还没开始的运行，然后开始执行 */
  function launch(run: Run): Run {
    const item: Saved = { run, events: [], logs: new Map(), listeners: new Set() };
    saved.set(run.id, item);
    const wake = () => {
      for (const listener of item.listeners) listener();
    };
    item.engine = startEngine({
      run,
      graph: findVersion(run.workflow_id, run.workflow_version).graph,
      executors,
      limit,
      emit: (event, next) => {
        // 真实项目里这两句在同一个事务里，提交之后再通知
        item.events.push(event);
        item.run = next;
        wake();
      },
      log: (nodeId, text) => {
        const lines = item.logs.get(nodeId) ?? [];
        const line = { id: (lines.at(-1)?.id ?? 0) + 1, text };
        item.logs.set(nodeId, [...lines.slice(1 - LOG_LIMIT), line]);
        wake();
      },
    });
    return item.run;
  }
  // #endregion launch

  function blankRun(version: Version, input: Values, nodes: Record<string, NodeRun>): Run {
    const id = `run_${crypto.randomUUID().slice(0, 8)}`;
    return {
      id,
      workflow_id: version.workflow_id,
      workflow_version: version.version,
      input,
      nodes,
      root_id: id,
      created_at: new Date().toISOString(),
      retry_of: null,
      status: 'queued',
      output: null,
      error: null,
      ended_at: null,
      last_seq: 0,
    };
  }

  function start(workflowId: string, version: number, input: Values): Run {
    const found = findVersion(workflowId, version);
    const nodes = Object.fromEntries(found.graph.nodes.map(({ id }) => [id, blankNode]));
    return launch(blankRun(found, input, nodes));
  }

  // #region retry
  /** 从失败或取消的地方再来：新的一次运行，做完的和跳过的带过去 */
  function retry(id: string): Run {
    const { run } = find(id);
    if (run.status !== 'failed' && run.status !== 'cancelled')
      throw new RequestError(409, '只有失败或取消的运行才能重试');
    // 重试出来的运行连成一条链，只有最后一次能再重试
    if ([...saved.values()].some((item) => item.run.retry_of === id))
      throw new RequestError(409, '它已经重试过了，请从最后一次运行重试');
    const nodes = Object.fromEntries(
      Object.entries(run.nodes).map(([nodeId, { status, inputs, outputs }]) => [
        nodeId,
        status === 'completed' || status === 'skipped'
          ? { ...blankNode, status, inputs, outputs, reused: true }
          : blankNode,
      ]),
    );
    const version = findVersion(run.workflow_id, run.workflow_version);
    const next = blankRun(version, run.input, nodes);
    return launch({ ...next, root_id: run.root_id, retry_of: run.id });
  }
  // #endregion retry

  // #region follow
  /** 有新的事件或日志就调用 listener，返回停止用的函数。拿到通知以后自己来取 */
  function follow(id: string, listener: () => void): () => void {
    const { listeners } = find(id);
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  /** 第 after 个之后的事件 */
  const eventsAfter = (id: string, after: number) => find(id).events.slice(after);
  // #endregion follow

  return {
    publish,
    start,
    retry,
    follow,
    eventsAfter,
    version: findVersion,
    latest: (workflowId: string) => findVersion(workflowId, versions.get(workflowId)?.length ?? 0),
    get: (id: string) => find(id).run,
    list: (workflowId: string) =>
      [...saved.values()]
        .map(({ run }) => run)
        .filter((run) => run.workflow_id === workflowId)
        .toReversed(),
    /** 已经结束的运行，取消它没有变化 */
    cancel: (id: string) => {
      const item = find(id);
      item.engine?.cancel();
      return item.run;
    },
    /** 等一次运行结束 */
    settled: async (id: string) => {
      const item = find(id);
      await item.engine?.done;
      return item.run;
    },
    logAfter: (id: string, nodeId: string, after: number) =>
      (find(id).logs.get(nodeId) ?? []).filter((line) => line.id > after),
    isEnded: (id: string) => isEnded(find(id).run),
  };
}
