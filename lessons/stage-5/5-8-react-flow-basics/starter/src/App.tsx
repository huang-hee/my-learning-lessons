import { useRef } from 'react';
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  type DefaultEdgeOptions,
} from '@xyflow/react';
import { useFlowDraft } from './useFlowDraft.ts';

const edgeOptions: DefaultEdgeOptions = { markerEnd: { type: MarkerType.ArrowClosed } };
const policy = {
  knowledgeBase: 'travel',
  documentId: 'expense-policy',
  version: 2,
  nightlyLimit: 650,
};

export function App() {
  const draft = useFlowDraft();
  const canvas = useRef<HTMLDivElement>(null);

  function placeAtCenter() {
    const rect = canvas.current?.getBoundingClientRect();
    if (rect) draft.place({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }

  return (
    <main className="workbench">
      <header className="heading">
        <p className="section-label">工作流编辑</p>
        <h1>差旅制度核对</h1>
        <p>连起查阅制度与确认通知两个步骤，保留本次排布。</p>
      </header>

      <div className="workspace">
        <section className="editor" aria-label="工作流编辑器">
          <div className="toolbar">
            <button
              className="primary"
              type="button"
              aria-pressed={draft.placing}
              onClick={draft.togglePlacement}
            >
              {draft.placing ? '取消放置' : '添加备注'}
            </button>
            <button type="button" onClick={draft.save}>
              保存快照
            </button>
            <button type="button" onClick={draft.restore} disabled={!draft.saved}>
              恢复快照
            </button>
          </div>
          {draft.placing && (
            <div className="placement">
              <span>点击画布空白处放置备注。</span>
              <button type="button" onClick={placeAtCenter}>
                放在画布中央
              </button>
            </div>
          )}
          <div className={draft.placing ? 'canvas placing' : 'canvas'} ref={canvas}>
            <ReactFlow
              nodes={draft.nodes}
              edges={draft.edges}
              viewport={draft.viewport}
              onNodesChange={draft.onNodesChange}
              onEdgesChange={draft.onEdgesChange}
              onViewportChange={draft.onViewportChange}
              onConnect={draft.onConnect}
              onInit={draft.onInit}
              onPaneClick={(event) => draft.place({ x: event.clientX, y: event.clientY })}
              defaultEdgeOptions={edgeOptions}
              zoomOnDoubleClick={false}
              zoomOnScroll={false}
              deleteKeyCode={['Backspace', 'Delete']}
              className="light"
              ariaLabelConfig={{
                'controls.zoomIn.ariaLabel': '放大',
                'controls.zoomOut.ariaLabel': '缩小',
                'controls.fitView.ariaLabel': '适应画布',
              }}
            >
              <Background color="#b0c0c8" gap={20} />
              <Controls showInteractive={false} aria-label="视口控制" />
            </ReactFlow>
          </div>
        </section>

        <aside className="details" aria-label="当前草稿">
          <h2>当前草稿</h2>
          <dl>
            <div>
              <dt>节点</dt>
              <dd>{draft.nodes.length}</dd>
            </div>
            <div>
              <dt>连线</dt>
              <dd>{draft.edges.length}</dd>
            </div>
            <div>
              <dt>缩放</dt>
              <dd>{Math.round(draft.viewport.zoom * 100)}%</dd>
            </div>
            <div>
              <dt>平移</dt>
              <dd>
                {Math.round(draft.viewport.x)}, {Math.round(draft.viewport.y)}
              </dd>
            </div>
          </dl>
          <p className="snapshot" role="status">
            {draft.status}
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
      </div>
    </main>
  );
}
