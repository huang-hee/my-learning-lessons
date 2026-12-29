import { titleIn } from './flow.ts';
import { shownStatus, statusLabels } from './labels.ts';
import { LogPanel } from './LogPanel.tsx';
import { runStore } from './runStore.ts';
import { useStore } from './store.ts';

function Data({ title, value }: { title: string; value: unknown }) {
  return (
    <>
      <h3>{title}</h3>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </>
  );
}

/** 选中的步骤收到了什么、送出了什么 */
export function StepPanel() {
  const id = useStore(runStore, (state) => state.selected);
  const title = useStore(runStore, ({ canvas }) => (id ? titleIn(canvas.nodes, id) : ''));
  const runId = useStore(runStore, ({ run }) => run?.id);
  const node = useStore(runStore, ({ run }) => (id ? run?.nodes[id] : undefined));
  const shown = useStore(runStore, ({ run }) => (id ? shownStatus(run, id) : undefined));
  if (!id || !runId || !node || !shown)
    return (
      <section className="step-panel">
        <h2>步骤详情</h2>
        <p>运行以后，点一个步骤看它的数据和日志。</p>
      </section>
    );
  return (
    <section className="step-panel">
      <h2>{title}</h2>
      <p>
        {statusLabels[shown].text}
        {node.error && `：${node.error.message}（${node.error.code}）`}
      </p>
      <Data title="收到" value={node.inputs} />
      <Data title="送出" value={node.outputs} />
      <LogPanel key={`${runId} ${id}`} runId={runId} nodeId={id} />
    </section>
  );
}
