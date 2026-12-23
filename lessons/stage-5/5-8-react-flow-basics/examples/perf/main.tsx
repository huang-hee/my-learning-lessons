// 造一张 count 个节点的图，按地址栏的 variant 换一种写法。测量脚本是 dev/measure.ts。
import '@xyflow/react/style.css';
import './perf.css';
import { memo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodes,
  useNodesState,
  useNodesStore,
  useShallow,
  type Edge,
  type Node,
  type NodeProps,
  type NodesStore,
} from '@xyflow/react';

type StepNode = Node<{ title: string; detail: string }, 'step'>;

const query = new URLSearchParams(location.search);
const count = Number(query.get('count') ?? 1000);
const variant = query.get('variant') ?? 'good';

// #region graph
const columns = Math.ceil(Math.sqrt(count));
const startNodes: StepNode[] = Array.from({ length: count }, (_, index) => ({
  id: `n${index}`,
  type: 'step',
  position: { x: (index % columns) * 190, y: Math.floor(index / columns) * 90 },
  data: { title: `步骤 ${index}`, detail: '核对住宿上限' },
}));
const startEdges: Edge[] = startNodes
  .slice(1)
  .map(({ id }, index) => ({ id: `e${index}`, source: `n${index}`, target: id }));
// #endregion graph

// #region card
function StepCard({ data }: NodeProps<StepNode>) {
  return (
    <div className="card">
      <Handle type="target" position={Position.Left} />
      <strong>{data.title}</strong>
      <span>{data.detail}</span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const MemoCard = memo(StepCard);
const memoTypes = { step: MemoCard };
const plainTypes = { step: StepCard } as unknown as typeof memoTypes;
// #endregion card

// #region use-nodes
// 只想显示节点总数，却订阅了整个节点列表
const CountingCard = memo(function CountingCard(props: NodeProps<StepNode>) {
  const total = useNodes().length;
  return (
    <div title={`共 ${total} 个节点`}>
      <StepCard {...props} />
    </div>
  );
});
const countingTypes = { step: CountingCard };
// #endregion use-nodes

// #region controlled
function Canvas({ types }: { types: typeof memoTypes }) {
  const [nodes, , onNodesChange] = useNodesState(startNodes);
  return (
    <ReactFlow
      nodes={nodes}
      edges={startEdges}
      nodeTypes={types}
      onNodesChange={onNodesChange}
      onlyRenderVisibleElements={variant === 'visible'}
      minZoom={0.05}
    />
  );
}
// #endregion controlled

// #region inline-handler
function CanvasWithInlineHandler({ types }: { types: typeof memoTypes }) {
  const [nodes, , onNodesChange] = useNodesState(startNodes);
  const [, setLast] = useState('');
  return (
    <ReactFlow
      nodes={nodes}
      edges={startEdges}
      nodeTypes={types}
      onNodesChange={onNodesChange}
      onNodeClick={(_, node) => setLast(node.id)}
      minZoom={0.05}
    />
  );
}
// #endregion inline-handler

// #region fresh-data
function CanvasWithFreshData() {
  const [nodes, , onNodesChange] = useNodesState(startNodes);
  const [, setLast] = useState('');
  // 每次渲染都给每个节点换一个新的 data 对象
  const withActions = nodes.map((node) => ({
    ...node,
    data: { ...node.data, onOpen: () => setLast(node.id) },
  }));
  return (
    <ReactFlow
      nodes={withActions}
      edges={startEdges}
      nodeTypes={memoTypes}
      onNodesChange={onNodesChange}
      minZoom={0.05}
    />
  );
}
// #endregion fresh-data

// #region types-in-render
function CanvasWithFreshTypes() {
  const [nodes, , onNodesChange] = useNodesState(startNodes);
  return (
    <ReactFlow
      nodes={nodes}
      edges={startEdges}
      nodeTypes={{ step: (props: NodeProps<StepNode>) => <StepCard {...props} /> }}
      onNodesChange={onNodesChange}
      minZoom={0.05}
    />
  );
}
// #endregion types-in-render

function Outline({ titles }: { titles: readonly string[] }) {
  return (
    <aside>
      {titles.map((title) => (
        <p key={title}>{title}</p>
      ))}
    </aside>
  );
}

// #region page-state
// 节点列表放在页面组件里，侧栏的大纲跟着每一次移动重新渲染
function PageWithOutline() {
  const [nodes, , onNodesChange] = useNodesState(startNodes);
  return (
    <>
      <Outline titles={nodes.map((node) => node.data.title)} />
      <ReactFlow
        nodes={nodes}
        edges={startEdges}
        nodeTypes={memoTypes}
        onNodesChange={onNodesChange}
        minZoom={0.05}
      />
    </>
  );
}
// #endregion page-state

// #region slice
// 大纲只订阅标题。标题没变时 useShallow 还给它上一次的数组
function SliceOutline() {
  const titles = useNodesStore(
    useShallow((state: NodesStore) => state.nodes.map((node) => String(node.data['title']))),
  );
  return <Outline titles={titles} />;
}

function PageWithSlice() {
  return (
    <ReactFlowProvider>
      <SliceOutline />
      <Canvas types={memoTypes} />
    </ReactFlowProvider>
  );
}
// #endregion slice

// #region unstable-selector
// map 每次都返回新数组，没有 useShallow
function UnstableOutline() {
  const titles = useNodesStore((state: NodesStore) =>
    state.nodes.map((node) => String(node.data['title'])),
  );
  return <Outline titles={titles} />;
}
// #endregion unstable-selector

const pages = {
  good: () => <Canvas types={memoTypes} />,
  plain: () => <Canvas types={plainTypes} />,
  handler: () => <CanvasWithInlineHandler types={memoTypes} />,
  'plain-handler': () => <CanvasWithInlineHandler types={plainTypes} />,
  data: () => <CanvasWithFreshData />,
  'use-nodes': () => <Canvas types={countingTypes} />,
  types: () => <CanvasWithFreshTypes />,
  page: () => <PageWithOutline />,
  slice: () => <PageWithSlice />,
  unstable: () => (
    <ReactFlowProvider>
      <UnstableOutline />
      <Canvas types={memoTypes} />
    </ReactFlowProvider>
  ),
  visible: () => <Canvas types={memoTypes} />,
  uncontrolled: () => (
    <ReactFlow
      defaultNodes={startNodes}
      defaultEdges={startEdges}
      nodeTypes={memoTypes}
      minZoom={0.05}
    />
  ),
};

const Page = pages[variant as keyof typeof pages];
createRoot(document.getElementById('root')!).render(<Page />);
