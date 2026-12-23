import { memo } from 'react';
import type { Edge, Viewport } from '@xyflow/react';

type Props = {
  nodeCount: number;
  selectedCount: number;
  edges: Edge[];
  viewport: Viewport;
  status: string;
};

export const Sidebar = memo(function Sidebar(props: Props) {
  const { nodeCount, selectedCount, edges, viewport, status } = props;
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
});
