import { useEffect, useId, useRef, useState } from 'react';
import {
  chainIds,
  chains,
  loadingChecks,
  percent,
  readCheck,
  summarizeRequests,
} from './operationsChecks';
import type { Chain, CheckResults, OperationsApi } from './operationsChecks';
import { DrillExercise, DrillOptions, DrillReview } from './OperationsDrillPanel';
import type { DrillResult } from './OperationsDrillPanel';
import { drills } from './operationsDrills';
import type { Drill } from './operationsDrills';
import './operations.css';

const badges = {
  loading: ['待检查', 'neutral'],
  denied: ['无权限', 'warning'],
  failure: ['读取失败', 'danger'],
  empty: ['暂无记录', 'neutral'],
  recorded: ['有记录', 'success'],
  pending: ['待确认', 'neutral'],
  warning: ['有告警', 'warning'],
};

function badgeFor(check: CheckResults[Chain]) {
  return badges[check.kind === 'ready' ? (check.evidence?.state ?? 'empty') : check.kind];
}

function CheckEvidence({ chain, check }: { chain: Chain; check: CheckResults[Chain] }) {
  if (check.kind === 'loading') return <p role="status">正在读取当前链路的记录。</p>;
  if (check.kind === 'failure' || check.kind === 'denied') {
    return (
      <p role="alert" className="operations-notice">
        {check.message}
      </p>
    );
  }
  if (check.kind !== 'ready' || !check.evidence) {
    return <p>{chains[chain].empty}</p>;
  }
  return (
    <>
      <p className="operations-evidence-title">{check.evidence.title}</p>
      <dl className="operations-data">
        {check.evidence.rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function CheckSample({
  checks,
  running,
  alert,
}: {
  checks: CheckResults;
  running: boolean;
  alert?: string;
}) {
  const metrics = summarizeRequests(
    Object.values(checks).flatMap((check) => (check.kind === 'loading' ? [] : [check.sample])),
  );
  return (
    <>
      <dl className="operations-data">
        <div>
          <dt>限额</dt>
          <dd>每租户 1000 次 / 60 秒（本地演示配置）</dd>
        </div>
        <div>
          <dt>业务告警</dt>
          <dd>{alert ?? '暂无'}</dd>
        </div>
        <div>
          <dt>入口 P95</dt>
          <dd>{metrics.p95 === undefined ? '暂无' : `${Math.round(metrics.p95)} ms`}</dd>
        </div>
        <div>
          <dt>本机采样</dt>
          <dd>
            {metrics.availability === undefined
              ? '暂无合格样本'
              : `${metrics.correct} / ${metrics.eligible} 次正确应答（${percent.format(metrics.availability)}）`}
            {metrics.excluded > 0 && ` · 权限拒绝排除 ${metrics.excluded} 次`}
            {running && ' · 读取中'}
          </dd>
        </div>
        <div>
          <dt>12.1 目标</dt>
          <dd>30 天可用性 ≥ 99.9% · 入口 P95 ≤ 800 ms · 未评估</dd>
        </div>
        <div>
          <dt>模型费用</dt>
          <dd>暂无</dd>
        </div>
      </dl>
      <p className="operations-method">
        本次只读取上述三条列表。失败计入合格样本，P95 只用正确应答的耗时。
      </p>
    </>
  );
}

function OperationsWorkspace({ api, workspaceId }: { api: OperationsApi; workspaceId: string }) {
  const [chain, setChain] = useState<Chain>('knowledge');
  const [generation, setGeneration] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    api: OperationsApi;
    generation: number;
    checks: CheckResults;
  }>();
  const [rateLimitExpired, setRateLimitExpired] = useState(0);
  const [scenario, setScenario] = useState<Drill>(drills[0]);
  const [open, setOpen] = useState<'exercise' | 'last'>();
  const [last, setLast] = useState<DrillResult>();
  const start = useRef<HTMLButtonElement>(null);
  const previousReport = useRef<HTMLButtonElement>(null);
  const previousView = useRef<typeof open>(undefined);
  const id = useId();

  useEffect(() => {
    const controller = new AbortController();
    for (const id of chainIds) {
      void readCheck(id, api, workspaceId, controller.signal).then((result) => {
        if (controller.signal.aborted) return;
        setSnapshot((previous) => ({
          api,
          generation,
          checks: {
            ...(previous?.api === api && previous.generation === generation
              ? previous.checks
              : loadingChecks),
            [id]: result,
          },
        }));
      });
    }
    return () => controller.abort();
  }, [api, workspaceId, generation]);

  const checks =
    snapshot?.api === api && snapshot.generation === generation ? snapshot.checks : loadingChecks;
  const results = Object.values(checks);
  const running = results.some(({ kind }) => kind === 'loading');
  const failure = results.some(({ kind }) => kind === 'failure');
  const ready = results.filter((check) => check.kind === 'ready');
  const check = checks[chain];
  const deadline = Math.max(
    0,
    ...results.map((result) => (result.kind === 'failure' ? (result.retryAt ?? 0) : 0)),
  );
  const rateLimited = deadline > rateLimitExpired;

  useEffect(() => {
    if (!deadline) return;
    const timer = window.setTimeout(
      () => setRateLimitExpired(deadline),
      Math.max(0, deadline - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [deadline]);

  const canExercise = ready.length > 0 && ready.every(({ canWrite }) => canWrite);
  const view = canExercise ? open : undefined;
  useEffect(() => {
    if (!view && previousView.current) {
      if (previousView.current === 'last') previousReport.current?.focus();
      else start.current?.focus();
    }
    previousView.current = view;
  }, [view]);

  if (view === 'exercise') {
    return (
      <DrillExercise
        scenario={scenario}
        select={setScenario}
        back={() => setOpen(undefined)}
        save={setLast}
      />
    );
  }
  if (view === 'last' && last) {
    return <DrillReview result={last} back={() => setOpen(undefined)} />;
  }

  return (
    <div className="operations-layout">
      <section className="operations-card" aria-labelledby={`${id}-chains-heading`}>
        <h2 id={`${id}-chains-heading`}>业务链路</h2>
        <p>当前工作区 · 本次检查</p>
        <fieldset className="operations-options operations-chains">
          <legend className="sr-only">选择业务链路</legend>
          {chainIds.map((chainId) => {
            const [label, tone] = badgeFor(checks[chainId]);
            const statusId = `${id}-${chainId}-status`;
            return (
              <label key={chainId}>
                <input
                  type="radio"
                  name={`${id}-chain`}
                  checked={chainId === chain}
                  onChange={() => setChain(chainId)}
                  aria-controls={`${id}-check`}
                  aria-describedby={statusId}
                  aria-label={chains[chainId].title}
                />
                <span className="operations-option">
                  <span className="operations-chain-heading">
                    <strong>{chains[chainId].title}</strong>
                    <span className="operations-badge" data-tone={tone} id={statusId}>
                      {label}
                    </span>
                  </span>
                  <span className="operations-route">{chains[chainId].route}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
        <section
          className="operations-check"
          id={`${id}-check`}
          aria-label={`本次检查 · ${chains[chain].title}`}
        >
          <h3>本次检查</h3>
          <CheckEvidence chain={chain} check={check} />
          <CheckSample
            checks={checks}
            running={running}
            alert={check.kind === 'ready' ? check.evidence?.warning : undefined}
          />
          <button
            type="button"
            aria-disabled={running || rateLimited}
            onClick={() => {
              if (!running && !rateLimited) setGeneration((current) => current + 1);
            }}
          >
            {running ? '正在检查' : failure ? '重试检查' : '重新检查'}
          </button>
        </section>
      </section>

      <section
        className="operations-card operations-drill-selector"
        aria-labelledby={`${id}-drill-heading`}
      >
        <h2 id={`${id}-drill-heading`}>故障演练</h2>
        <p>模拟演练 · 在本地验证恢复过程。</p>
        {canExercise ? (
          <>
            <DrillOptions scenario={scenario} select={setScenario} />
            <button
              className="primary"
              type="button"
              ref={start}
              onClick={() => setOpen('exercise')}
            >
              开始演练
            </button>
            {last && (
              <button type="button" ref={previousReport} onClick={() => setOpen('last')}>
                查看上次复盘
              </button>
            )}
          </>
        ) : (
          <p className="operations-notice" role="status">
            {running
              ? '正在检查当前工作区权限。'
              : ready.length > 0
                ? '运行检查为只读。模拟演练需要操作权限。'
                : '读取工作区权限后可开始模拟演练。'}
          </p>
        )}
      </section>
    </div>
  );
}

export function OperationsPanel({ api, workspaceId }: { api: OperationsApi; workspaceId: string }) {
  return <OperationsWorkspace key={workspaceId} api={api} workspaceId={workspaceId} />;
}
