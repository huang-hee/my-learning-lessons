import { Canvas } from './Canvas.tsx';
import { ConnectionPanel } from './ConnectionPanel.tsx';
import { flowStore } from './flowStore.ts';
import { findUnfinished } from './rules.ts';
import { useStore } from './store.ts';
import { describeEnds, typeLabels } from './workflow.ts';

const { removeEdge } = flowStore.getState();

/** 一条连线一行。清单里显示的是文字，文字没变就不渲染 */
function EdgeList() {
  const text = useStore(flowStore, ({ nodes, edges }) =>
    JSON.stringify(edges.map((edge) => [edge.id, describeEnds(edge, nodes)])),
  );
  const rows = JSON.parse(text) as [string, string][];
  return (
    <ul className="edge-list" aria-label="当前连线">
      {rows.map(([id, ends]) => (
        <li key={id}>
          <span>{ends}</span>
          <button
            type="button"
            className="secondary"
            aria-label={`删除 ${ends}`}
            onClick={() => removeEdge(id)}
          >
            删除
          </button>
        </li>
      ))}
    </ul>
  );
}

/** 还缺哪些接线和参数。边改边看，不用等到导出 */
function UnfinishedList() {
  const text = useStore(flowStore, ({ nodes, edges }) =>
    JSON.stringify(findUnfinished(nodes, edges)),
  );
  const rows = JSON.parse(text) as string[];
  if (rows.length === 0) return null;
  return (
    <ul className="unfinished" aria-label="还没完成">
      {rows.map((row) => (
        <li key={row}>{row}</li>
      ))}
    </ul>
  );
}

function Status() {
  const message = useStore(flowStore, (state) => state.message);
  return <p role="status">{message}</p>;
}

export function App() {
  return (
    <main className="workbench">
      <header className="page-header">
        <h1>差旅制度核对</h1>
        <p>搭建住宿费用核对流程，先接通制度条款和核对结论，再交给通知草稿。</p>
      </header>
      <div className="workspace">
        <section className="sheet" aria-labelledby="canvas-title">
          <header className="sheet-heading">
            <div>
              <h2 id="canvas-title">流程画布</h2>
              <p>从右侧输出端口拖到左侧输入端口。拖连线的两端可以改接。</p>
            </div>
            <div className="legend">
              {(['citation', 'decision', 'text'] as const).map((type) => (
                <span key={type} data-kind={type}>
                  {typeLabels[type]}
                </span>
              ))}
            </div>
          </header>
          <Canvas />
          <Status />
          <UnfinishedList />
          <EdgeList />
        </section>
        <ConnectionPanel />
      </div>
    </main>
  );
}
