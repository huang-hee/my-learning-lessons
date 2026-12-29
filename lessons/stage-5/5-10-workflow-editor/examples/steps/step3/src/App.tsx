import { useEffect } from 'react';
import { startAutosave } from './autosave.ts';
import { Canvas } from './Canvas.tsx';
import { ConnectionPanel } from './ConnectionPanel.tsx';
import { flowStore } from './flowStore.ts';
import { canRedo, canUndo } from './history.ts';
import { isDirty } from './saving.ts';
import { useStore } from './store.ts';
import { useShortcuts } from './useShortcuts.ts';
import { steps, type StepKind } from './workflow.ts';

const actions = flowStore.getState();
const kinds = Object.keys(steps) as StepKind[];

/** 有没有没保存的改动，草稿写下来没有 */
function SaveState() {
  const dirty = useStore(flowStore, isDirty);
  const draftSaved = useStore(flowStore, (state) => state.draftSaved);
  const revision = useStore(flowStore, (state) => state.revision);
  return (
    <p className="save-state" data-dirty={dirty} aria-label="保存状态">
      {dirty ? '有没保存的改动' : `第 ${revision} 版，已保存`}
      {dirty && !draftSaved && '，草稿没有存下来，请现在保存'}
    </p>
  );
}

function Conflict() {
  const conflict = useStore(flowStore, (state) => state.conflict);
  const revision = useStore(flowStore, (state) => state.revision);
  if (conflict === undefined) return null;
  return (
    <div className="conflict" role="alert">
      <p>
        你的改动基于第 {revision} 版，别人已经保存了第 {conflict} 版。
      </p>
      <button type="button" onClick={() => void actions.takeTheirs()}>
        换成对方的
      </button>
      <button type="button" className="danger" onClick={() => void actions.keepMine()}>
        用我的覆盖
      </button>
    </div>
  );
}

function Toolbar() {
  const undoable = useStore(flowStore, ({ history }) => canUndo(history));
  const redoable = useStore(flowStore, ({ history }) => canRedo(history));
  const saving = useStore(flowStore, (state) => state.saving);
  const missing = useStore(flowStore, ({ problems }) => [...problems.values()].flat().length);
  return (
    <div className="toolbar" role="toolbar" aria-label="编辑">
      <button type="button" onClick={actions.undo} disabled={!undoable}>
        撤销
      </button>
      <button type="button" onClick={actions.redo} disabled={!redoable}>
        重做
      </button>
      <button type="button" onClick={actions.duplicate}>
        复制一份
      </button>
      <button type="button" onClick={actions.layout}>
        自动布局
      </button>
      <span className="runnable" data-ready={missing === 0}>
        {missing === 0 ? '可以运行' : `还差 ${missing} 处才能运行`}
      </span>
      <button type="button" className="primary" onClick={() => void actions.save()}>
        {saving ? '正在保存' : '保存'}
      </button>
    </div>
  );
}

function Palette() {
  return (
    <section className="palette">
      <h2>添加步骤</h2>
      {kinds.map((kind) => (
        <button key={kind} type="button" onClick={() => actions.addStep(kind)}>
          {steps[kind].label}
        </button>
      ))}
    </section>
  );
}

function Status() {
  const message = useStore(flowStore, (state) => state.message);
  return <p role="status">{message}</p>;
}

/** 开发时 StrictMode 会把 effect 跑两遍。流程只打开一次，不然第二次会盖掉第一次的说明 */
let opening = false;

export function App() {
  const opened = useStore(flowStore, (state) => state.revision > 0);
  // store 换成新的时 open 跟着变，流程就再打开一次
  const open = useStore(flowStore, (state) => state.open);
  useShortcuts();
  useEffect(() => {
    if (!opening) void open();
    opening = true;
    return startAutosave();
  }, [open]);

  return (
    <main className="workbench">
      <header className="page-header">
        <h1>差旅费用核对</h1>
        {opened && <SaveState />}
      </header>
      <Conflict />
      <div className="workspace">
        <section className="sheet" aria-label="流程画布">
          <Toolbar />
          <div className="workflow-canvas">{opened && <Canvas />}</div>
          <Status />
        </section>
        <aside className="side" aria-label="编辑工具">
          <Palette />
          <ConnectionPanel />
        </aside>
      </div>
    </main>
  );
}
