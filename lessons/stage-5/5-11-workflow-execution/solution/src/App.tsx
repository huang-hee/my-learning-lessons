import { useEffect, useState } from 'react';
import { createExecution, initialExecution, type RunStatus } from './execution.ts';
import { statusLabels, WorkflowCanvas } from './WorkflowCanvas.tsx';
import { graph, labels, localExecutor, scenarios, type Scenario } from './workflow.ts';
import './styles.css';

const runStatusLabels: Record<RunStatus, string> = {
  idle: '等待开始',
  running: '运行中',
  completed: '运行完成',
  failed: '运行失败',
  cancelled: '已取消',
};

export function App() {
  const [execution, setExecution] = useState(() => initialExecution(graph));
  const [runner] = useState(() => createExecution(graph, setExecution));
  const [scenario, setScenario] = useState<Scenario>('normal');
  const running = execution.status === 'running';
  const draft = execution.steps['draft']!;
  const evidence = execution.steps['lodging']!;
  const failed = graph.nodes.filter(({ id }) => execution.steps[id]!.status === 'failed');

  useEffect(() => () => runner.cancel(), [runner]);

  function begin() {
    void runner.start(localExecutor(scenario));
  }

  function retry(stepId: string) {
    void runner.retry(stepId, localExecutor(scenario));
  }

  return (
    <main className="shell">
      <header>
        <p className="context">工作流 / 差旅制度核对</p>
        <h1>差旅制度核对</h1>
        <p className="subtitle">核对住宿上限和适用范围，生成一份本地通知草稿。</p>
      </header>
      <section className="run-bar" aria-label="执行控制">
        <div className="run-heading">
          <strong>工作流运行</strong>
          <span className="run-status" role="status" data-status={execution.status}>
            {execution.runId > 0 && `运行 #${execution.runId} · `}
            {runStatusLabels[execution.status]}
          </span>
        </div>
        <div className="run-actions">
          <label>
            演示场景
            <select
              disabled={running}
              value={scenario}
              onChange={(event) => setScenario(event.target.value as Scenario)}
            >
              {Object.entries(scenarios).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" disabled={running} onClick={begin}>
            开始运行
          </button>
          <button disabled={!running} onClick={() => runner.cancel()}>
            取消运行
          </button>
        </div>
      </section>

      <div className="workspace">
        <section className="panel canvas-panel" aria-labelledby="canvas-title">
          <div className="panel-header">
            <h2 id="canvas-title">执行画布</h2>
            <span>4 个节点</span>
          </div>
          <div className="canvas">
            <WorkflowCanvas execution={execution} />
          </div>
        </section>

        <aside className="side">
          <section className="panel detail" aria-labelledby="draft-title">
            <h2 id="draft-title">通知草稿</h2>
            {draft.output ? (
              <p className="draft">{draft.output}</p>
            ) : (
              <p className="empty">住宿和适用范围均核对成功后显示草稿。</p>
            )}
            {evidence.output && <p className="evidence">{evidence.output}</p>}
            {failed.map(({ id }) => (
              <div className="error" key={id}>
                <p>
                  {labels[id]}：{execution.steps[id]!.error}
                </p>
                <button disabled={execution.status !== 'failed'} onClick={() => retry(id)}>
                  重试{labels[id]}
                </button>
              </div>
            ))}
          </section>

          <section className="panel activity" aria-labelledby="activity-title">
            <div className="panel-header">
              <h2 id="activity-title">步骤记录</h2>
              {execution.runId > 0 && <span>运行 #{execution.runId}</span>}
            </div>
            {execution.events.length ? (
              <ol aria-label="步骤记录" className="events">
                {execution.events.toReversed().map(({ stepId, status, attempt }, index) => (
                  <li key={execution.events.length - index}>
                    <strong>{labels[stepId as keyof typeof labels]}</strong>
                    <span>
                      {statusLabels[status]}
                      {attempt > 0 && ` · 第 ${attempt} 次`}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty activity-empty">开始运行后显示各步骤的状态变化。</p>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}
