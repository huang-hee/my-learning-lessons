import { useEdgesStore, useNodesStore, useViewport } from '@xyflow/react';
import { useStore } from './store.ts';
import { ui } from './history.ts';

export function Sidebar() {
  const nodeCount = useNodesStore((state) => state.nodes.length);
  const selectedCount = useNodesStore(
    (state) => state.nodes.filter((node) => node.selected).length,
  );
  const edges = useEdgesStore((state) => state.edges);
  const viewport = useViewport();
  const status = useStore(ui, (state) => state.status);
  return (
    <aside className="details" aria-label="当前草稿">
      <h2>当前草稿</h2>
      <dl>
        <div>
          <dt>节点</dt>
          <dd>{nodeCount}</dd>
        </div>
        <div>
          <dt>选中</dt>
          <dd>{selectedCount}</dd>
        </div>
        <div>
          <dt>连线</dt>
          <dd>{edges.length}</dd>
        </div>
        <div>
          <dt>缩放</dt>
          <dd>{Math.round(viewport.zoom * 100)}%</dd>
        </div>
        <div>
          <dt>平移</dt>
          <dd>
            {Math.round(viewport.x)}, {Math.round(viewport.y)}
          </dd>
        </div>
      </dl>
      <ul className="edge-list" aria-label="连线清单">
        {edges.map((edge) => (
          <li key={edge.id}>
            {edge.source} → {edge.target}
          </li>
        ))}
      </ul>
      <p className="snapshot" role="status">
        {status}
      </p>
    </aside>
  );
}
