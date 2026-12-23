import { useEffect } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { Canvas, PlacementHint } from './Canvas.tsx';
import { draftStore } from './draftStore.ts';
import { Sidebar } from './Sidebar.tsx';
import { useStore } from './store.ts';

const actions = draftStore.getState();

/** Ctrl/⌘ + Z 撤销，加 Shift 重做。焦点在输入框里时留给浏览器撤销文字 */
function useUndoKeys() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const typing =
        event.target instanceof HTMLElement && event.target.closest('input, textarea, select');
      if (typing || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      event.preventDefault();
      if (event.shiftKey) actions.redo();
      else actions.undo();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

// #region toolbar
function Toolbar() {
  const placing = useStore(draftStore, (state) => state.placing);
  const saved = useStore(draftStore, (state) => state.snapshot !== undefined);
  const canUndo = useStore(draftStore, (state) => state.past.length > 0);
  const canRedo = useStore(draftStore, (state) => state.future.length > 0);

  return (
    <div className="toolbar">
      <button
        className="primary"
        type="button"
        aria-pressed={placing}
        onClick={actions.togglePlacement}
      >
        {placing ? '取消放置' : '添加备注'}
      </button>
      <button type="button" onClick={actions.undo} disabled={!canUndo}>
        撤销
      </button>
      <button type="button" onClick={actions.redo} disabled={!canRedo}>
        重做
      </button>
      <button type="button" onClick={actions.save}>
        保存快照
      </button>
      <button type="button" onClick={actions.restore} disabled={!saved}>
        恢复快照
      </button>
      <label className="flow-name">
        流程名称
        <input defaultValue="差旅制度核对" />
      </label>
    </div>
  );
}
// #endregion toolbar

export function App() {
  useUndoKeys();

  return (
    <main className="workbench">
      <header className="heading">
        <p className="section-label">工作流编辑</p>
        <h1>差旅制度核对</h1>
        <p>连起查阅制度与确认通知两个步骤，保留本次排布。</p>
      </header>

      <ReactFlowProvider>
        <div className="workspace">
          <section className="editor" aria-label="工作流编辑器">
            <Toolbar />
            <PlacementHint />
            <Canvas />
          </section>
          <Sidebar />
        </div>
      </ReactFlowProvider>
    </main>
  );
}
