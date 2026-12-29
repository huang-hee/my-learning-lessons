import { isNodeEvent, type NodeEvent, type NodeRun, type Run, type RunEvent } from './contract.ts';

// #region apply-node
/** 一个事件之后，这个步骤是什么样。不改 node，返回新的 */
function applyToNode(node: NodeRun, event: NodeEvent): NodeRun {
  const { type, at, data } = event;
  switch (type) {
    case 'node.started':
      return {
        ...node,
        status: 'running',
        attempts: data.attempt,
        inputs: data.inputs,
        started_at: node.started_at ?? at, // 自动再试时，仍从第一次算起
      };
    case 'node.retrying':
      return { ...node, error: data.error };
    case 'node.completed': {
      const done: NodeRun = { ...node, status: 'completed', outputs: data.outputs, error: null };
      return data.reused
        ? { ...done, inputs: data.inputs ?? {}, reused: true }
        : { ...done, ended_at: at };
    }
    case 'node.failed':
      return { ...node, status: 'failed', error: data.error, ended_at: at };
    case 'node.skipped':
      return { ...node, status: 'skipped', reused: data.reused ?? false };
    case 'node.cancelled':
      return { ...node, status: 'cancelled', ended_at: at };
    case 'node.approval_required':
      return { ...node, status: 'waiting_approval', inputs: data.inputs, started_at: at };
    case 'node.approval_resolved':
      return { ...node, status: 'completed', outputs: data.outputs, ended_at: at };
  }
}
// #endregion apply-node

// #region apply-event
/** 一个事件之后，这次运行是什么样。没有变的步骤还是原来的对象 */
export function applyEvent(run: Run, event: RunEvent): Run {
  const next: Run = { ...run, last_seq: event.seq };
  if (isNodeEvent(event)) {
    const id = event.data.node_id;
    const node = run.nodes[id];
    if (!node) throw new Error(`事件里的步骤 ${id} 不在这次运行里`);
    next.nodes = { ...run.nodes, [id]: applyToNode(node, event) };
    if (event.type === 'node.approval_required' || event.type === 'node.approval_resolved') {
      const waiting = Object.values(next.nodes).some(({ status }) => status === 'waiting_approval');
      next.status = waiting ? 'waiting_approval' : 'running';
    }
    return next;
  }
  switch (event.type) {
    case 'run.started':
      return { ...next, ...event.data, id: event.run_id, status: 'running' };
    case 'run.completed':
      return { ...next, status: 'completed', output: event.data.output, ended_at: event.at };
    case 'run.failed':
      return { ...next, status: 'failed', error: event.data.error, ended_at: event.at };
    case 'run.cancelled':
      return { ...next, status: 'cancelled', ended_at: event.at };
  }
}
// #endregion apply-event
