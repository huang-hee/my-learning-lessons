import { isNodeEvent, type NodeEvent, type NodeRun, type Run, type RunEvent } from './contract.ts';

/** 第 1 步：一个事件之后，这个步骤是什么样。不改 node，返回新的 */
function applyToNode(node: NodeRun, event: NodeEvent): NodeRun {
  void event;
  return node;
}

/** 第 1 步：一个事件之后，这次运行是什么样。不改 run，返回新的，没有变的步骤还是原来的对象 */
export function applyEvent(run: Run, event: RunEvent): Run {
  void [isNodeEvent(event), applyToNode];
  return run;
}
