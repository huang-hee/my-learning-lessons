import type { ReactElement } from 'react';
import type { Clock } from './clock.ts';
import { approvalLabels, runLabels, toolLabel } from './labels.ts';
import { Metrics } from './Metrics.tsx';
import type { RunTimeline } from './model.ts';

// region panel-props
type ChildRuns = Readonly<Record<string, RunTimeline>>;

export type TimelinePanelProps = {
  run: RunTimeline;
  clock: Clock;
  /** 工具调用另起了一个任务时，它的时间线；键是 call_id */
  childRuns?: ChildRuns;
  /** 任务或子任务的缺口补取了几次都没补上 */
  lost?: boolean;
  onReload?: () => void;
};
// endregion panel-props

/** 第 3 步：现在是平铺的列表，不能折叠，也没有提示和播报 */
export function TimelinePanel({ run, clock }: TimelinePanelProps): ReactElement {
  const { startedAtMs } = run;
  return (
    <section className="timeline" aria-label="执行记录" tabIndex={0}>
      <div className="row">
        <span>任务执行</span>
        <Metrics
          span={run}
          label={runLabels[run.status]}
          runStartedAtMs={startedAtMs}
          clock={clock}
        />
      </div>
      <ol className="branch" aria-label="工具调用">
        {run.tools.map((tool) => (
          <li key={tool.callId}>
            <div className="row">
              <span>{tool.name || '未命名工具'}</span>
              <Metrics
                span={tool}
                label={toolLabel(tool)}
                runStartedAtMs={startedAtMs}
                clock={clock}
              />
            </div>
            <ol className="branch" aria-label="确认记录">
              {tool.approvals.map((approval) => (
                <li key={approval.seq} className="row">
                  <span>人工确认</span>
                  <Metrics
                    span={approval}
                    label={approvalLabels[approval.status]}
                    runStartedAtMs={startedAtMs}
                    clock={clock}
                  />
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ol>
    </section>
  );
}
