import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/style.css';
import type { Execution, StepStatus } from './execution.ts';
import { graph, labels } from './workflow.ts';

export const statusLabels: Record<StepStatus, string> = {
  pending: '待执行',
  running: '执行中',
  completed: '已完成',
  failed: '失败',
  blocked: '被阻断',
  cancelled: '已取消',
};

const descriptions: Record<keyof typeof labels, string> = {
  policy: '差旅制度样本',
  lodging: '提取每晚住宿上限',
  audience: '提取适用范围',
  draft: '合并两项核对结论',
};

type ExecutionNode = Node<
  { label: string; description: string; status: StepStatus; attempt: number },
  'execution'
>;

function StepCard({ id, data }: NodeProps<ExecutionNode>) {
  return (
    <div className="step-card" data-status={data.status}>
      {id === 'draft' ? (
        <>
          <Handle type="target" id="lodging" position={Position.Top} style={{ left: '28%' }} />
          <Handle type="target" id="audience" position={Position.Top} style={{ left: '72%' }} />
        </>
      ) : (
        id !== 'policy' && <Handle type="target" id="citation" position={Position.Top} />
      )}
      <strong>{data.label}</strong>
      <small>{data.description}</small>
      <span className="step-status">
        {statusLabels[data.status]}
        {data.attempt > 0 && ` · 第 ${data.attempt} 次`}
      </span>
      {id !== 'draft' && (
        <Handle
          type="source"
          id={id === 'policy' ? 'citation' : 'decision'}
          position={Position.Bottom}
        />
      )}
    </div>
  );
}

const nodeTypes = { execution: StepCard };

export function WorkflowCanvas({ execution }: { execution: Execution }) {
  // #region project-nodes
  const nodes: ExecutionNode[] = graph.nodes.map((node) => {
    const { status, attempt } = execution.steps[node.id]!;
    return {
      ...node,
      type: 'execution',
      ariaLabel: `${labels[node.id]}，${statusLabels[status]}`,
      data: { label: labels[node.id], description: descriptions[node.id], status, attempt },
    };
  });
  // #endregion project-nodes

  // #region project-edges
  const edges: Edge[] = graph.edges.map((edge) => {
    const from = execution.steps[edge.source]!.status;
    const to = execution.steps[edge.target]!.status;
    const ready = from === 'completed';
    return {
      ...edge,
      type: 'smoothstep',
      animated: ready && to === 'running',
      className: to === 'blocked' ? 'edge-blocked' : ready ? 'edge-ready' : undefined,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: to === 'blocked' ? '#a25734' : ready ? '#167864' : '#64748b',
      },
    };
  });
  // #endregion project-edges
  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      fitView
      fitViewOptions={{ padding: 0.08, maxZoom: 1.14 }}
      minZoom={0.45}
    >
      <Background gap={18} color="#cad8dd" />
      <Controls showInteractive={false} aria-label="画布缩放" />
    </ReactFlow>
  );
}
