import { useEffect, useId, useRef, useState } from 'react';
import { percent } from './operationsChecks';
import { checkRecovery, drills, startDrill } from './operationsDrills';
import type { Drill } from './operationsDrills';

type DrillOptionsProps = { scenario: Drill; select: (drill: Drill) => void };

export function DrillOptions({ scenario, select }: DrillOptionsProps) {
  const id = useId();
  return (
    <fieldset className="operations-options operations-scenarios">
      <legend className="sr-only">选择模拟故障</legend>
      {drills.map((drill) => (
        <label key={drill.name}>
          <input
            type="radio"
            name={id}
            checked={scenario === drill}
            onChange={() => select(drill)}
          />
          <span className="operations-option">{drill.name}</span>
        </label>
      ))}
    </fieldset>
  );
}

type Run = ReturnType<typeof startDrill>;
type Recovery = ReturnType<typeof checkRecovery>;
export type DrillResult = Recovery & { run: Run };

type Phase =
  | { kind: 'confirm' | 'running' | 'runError' }
  | { kind: 'detected' | 'recovering'; run: Run }
  | { kind: 'result' | 'review'; result: DrillResult };

export function DrillExercise({
  scenario,
  select,
  back,
  save,
}: DrillOptionsProps & { back: () => void; save: (result: DrillResult) => void }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'confirm' });
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (phase.kind !== 'running' && phase.kind !== 'recovering') return;
    const timer = window.setTimeout(() => {
      if (phase.kind === 'running') {
        const run = startDrill(scenario);
        setPhase(run.fault.detected ? { kind: 'detected', run } : { kind: 'runError' });
      } else if (phase.kind === 'recovering') {
        setPhase({ kind: 'result', result: { ...checkRecovery(phase.run), run: phase.run } });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [phase, scenario]);

  useEffect(() => {
    heading.current?.focus();
  }, [phase.kind]);

  const id = useId();
  if (phase.kind === 'review') return <DrillReview result={phase.result} back={back} />;

  let title: string;
  let description: string;
  switch (phase.kind) {
    case 'confirm':
      title = '运行一次模拟故障';
      description = '模拟故障和恢复过程使用本地演示数据。';
      break;
    case 'running':
      title = '正在演练';
      description = '正在模拟故障，并收集检查证据。';
      break;
    case 'detected':
      title = '已检测到模拟故障';
      description = phase.run.fault.evidence;
      break;
    case 'recovering':
      title = '正在检查恢复';
      description = phase.run.fault.evidence;
      break;
    case 'result':
      title = phase.result.verification.passed ? '已验证恢复' : '恢复检查未完成';
      description = phase.result.verification.evidence;
      break;
    case 'runError':
      title = '演练未完成';
      description = '这次演练未检测到预期故障。可以重试。';
      break;
  }

  return (
    <section className="operations-card operations-exercise" aria-labelledby={id}>
      <h2 ref={heading} tabIndex={-1} id={id}>
        {title}
      </h2>
      <p>{description}</p>
      {phase.kind === 'confirm' ? (
        <DrillOptions scenario={scenario} select={select} />
      ) : (
        <div className="operations-highlight">
          <small>模拟演练场景</small>
          <strong>{scenario.name}</strong>
        </div>
      )}
      <div className="actions">
        {phase.kind === 'confirm' && (
          <button type="button" className="primary" onClick={() => setPhase({ kind: 'running' })}>
            确认开始
          </button>
        )}
        {phase.kind === 'detected' && (
          <button
            type="button"
            className="primary"
            onClick={() => setPhase({ kind: 'recovering', run: phase.run })}
          >
            检查恢复
          </button>
        )}
        {phase.kind === 'runError' && (
          <button type="button" className="primary" onClick={() => setPhase({ kind: 'running' })}>
            重试演练
          </button>
        )}
        {phase.kind === 'result' && (
          <>
            {!phase.result.verification.passed && (
              <button
                type="button"
                className="primary"
                onClick={() => setPhase({ kind: 'recovering', run: phase.result.run })}
              >
                重试恢复检查
              </button>
            )}
            <button
              type="button"
              className="primary"
              onClick={() => {
                save(phase.result);
                setPhase({ kind: 'review', result: phase.result });
              }}
            >
              查看复盘
            </button>
          </>
        )}
        <button type="button" onClick={back}>
          返回运行检查
        </button>
      </div>
    </section>
  );
}

export function DrillReview({ result, back }: { result: DrillResult; back: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const { report, verification, run } = result;
  const { metrics } = report;
  useEffect(() => heading.current?.focus(), []);

  return (
    <section className="operations-card operations-exercise" aria-labelledby={id}>
      <h2 ref={heading} tabIndex={-1} id={id}>
        演练复盘
      </h2>
      <p>本次使用本地模拟样本。实际工作区的检查结果见运行检查。</p>
      <div className="operations-highlight">
        <small>模拟演练场景</small>
        <strong>{run.drill.name}</strong>
      </div>
      <div className="operations-review-row">
        <h3>恢复结果 · {verification.passed ? '验证通过' : '验证未通过'}</h3>
        <p>{run.fault.evidence}</p>
        <p>{verification.evidence}</p>
      </div>
      <div className="operations-review-row">
        <h3>容量报告</h3>
        <p>
          样本 {report.count} 个请求 · 峰值并行 {report.peak} · {report.rate.toFixed(1)} 次 / 秒 ·
          模拟窗口 {report.windowMs} ms
        </p>
        <p>
          正确应答 {metrics.correct} / {metrics.eligible}
          {metrics.availability === undefined ? '' : `（${percent.format(metrics.availability)}）`}
          {' · 入口 P95 '}
          {metrics.p95 === undefined ? '暂无' : `${metrics.p95} ms`}
        </p>
      </div>
      <div className="operations-review-row">
        <h3>估算成本</h3>
        <p>
          模拟总费用 ¥{report.total.toFixed(3)}（含失败、重试与分摊） · 完成 {report.completions} 条
          · {report.unitCost === undefined ? '单位费用暂无' : `¥${report.unitCost.toFixed(5)} / 条`}
        </p>
      </div>
      <div className="operations-review-row">
        <h3>复盘行动</h3>
        <p>{run.drill.action}</p>
      </div>
      <button type="button" onClick={back}>
        返回运行检查
      </button>
    </section>
  );
}
