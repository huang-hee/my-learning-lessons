import { draftStore } from './draftStore.ts';
import { useStore } from './store.ts';

const policy = {
  knowledgeBase: 'travel',
  documentId: 'expense-policy',
  version: 2,
  nightlyLimit: 650,
};

export function Sidebar() {
  // #region slices
  const nodeCount = useStore(draftStore, (state) => state.nodes.length);
  const selectedCount = useStore(
    draftStore,
    (state) => state.nodes.filter((node) => node.selected).length,
  );
  const edges = useStore(draftStore, (state) => state.edges);
  const viewport = useStore(draftStore, (state) => state.viewport);
  const status = useStore(draftStore, (state) => state.status);
  // #endregion slices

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
      <h2>引用资料</h2>
      <p className="evidence">
        差旅制度 · 第 {policy.version} 版<br />
        住宿上限 <strong>{policy.nightlyLimit} 元／晚</strong>
      </p>
      <p className="detail-note">
        <code>
          {policy.knowledgeBase}/{policy.documentId}
        </code>
        <br />
        教学校验数据，快照保留在当前页。
      </p>
    </aside>
  );
}
