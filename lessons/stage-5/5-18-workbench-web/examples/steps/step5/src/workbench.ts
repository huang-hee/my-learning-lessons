import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Citation, ReportArgs } from './contracts.ts';
import { demoKnowledge, sessions } from './demo-knowledge.ts';
import { createHttpKnowledge } from './knowledge.ts';
import { monitor, watchRuns } from './monitoring.ts';
import { usePlace } from './place.ts';
import { account } from './platform/account.ts';
import { initialView, project } from './projection.ts';
import { emptySource, RunEngine } from './run-engine.ts';
import { useRunHistory } from './run-history.ts';

declare const __WORKBENCH_GATEWAY__: 'demo' | 'http';
const gateway = typeof __WORKBENCH_GATEWAY__ === 'undefined' ? 'demo' : __WORKBENCH_GATEWAY__;
const sessionIds = sessions.map(({ id }) => id);

export function useWorkbench() {
  const [engine] = useState(
    () => new RunEngine(gateway === 'http' ? createHttpKnowledge() : demoKnowledge),
  );
  const [place, go] = usePlace();
  useSyncExternalStore(engine.subscribe, engine.getRevision);
  const saved = useRunHistory(engine, account, sessionIds);
  useEffect(() => watchRuns(engine, sessionIds), [engine]);

  const selected = sessions.find((session) => session.id === place.sessionId) ?? sessions[0];
  const latest = engine.getRun(selected.id);
  const linked = place.runId === null ? undefined : engine.getRun(selected.id, place.runId);
  const run = linked ?? latest;
  const entries = run?.entries ?? [];
  const missing = place.runId !== null && !linked;
  // 地址里的第几步说的是链接里那次核对。那次不在，就不能拿去截最近一次
  const step = missing ? null : place.step;
  const replay = run && step !== null ? Math.min(step, entries.length) : null;
  const view = run ? project(run.id, entries, replay ?? Infinity) : initialView();

  const runId = run?.id ?? null;

  return {
    gateway,
    account,
    sessions,
    selected,
    view,
    /** 正在看的这次核对 */
    runId,
    isLatest: run === latest,
    /** 地址里的核对记录不在这个浏览器里 */
    missingRun: saved !== null && missing,
    saved,
    runs: engine.getRuns(selected.id).map(({ id, question, entries }) => ({
      id,
      question,
      at: entries[0]?.event.at ?? '',
      status: project(id, entries).status,
    })),
    events: entries
      .filter(({ event }) => event.seq <= (replay ?? Infinity))
      .map(({ event }) => event),
    eventCount: entries.length,
    source: replay === null ? engine.getSource(selected.id) : emptySource,
    replay,
    /** 回放时把编号也写进地址，复制给别人看到的是同一步 */
    setReplay(step: number | null) {
      go({ sessionId: selected.id, runId, step }, 'replace');
    },
    selectSession(id: string) {
      if (id === selected.id || !sessions.some((session) => session.id === id)) return;
      engine.clearSource(selected.id);
      go({ sessionId: id, runId: null, step: null }, 'push');
    },
    selectRun(id: string) {
      engine.clearSource(selected.id);
      go({ sessionId: selected.id, runId: id === latest?.id ? null : id, step: null }, 'push');
    },
    async start(question: string) {
      if (replay !== null) return;
      if (place.runId !== null) {
        go({ sessionId: selected.id, runId: null, step: null }, 'push');
      }
      await engine.start(selected, question);
    },
    stop() {
      if (run && replay === null) engine.stop(selected.id, run.id);
    },
    decide(decision: 'approve' | 'reject', args: ReportArgs) {
      if (run && replay === null && view.approval) {
        engine.decide(selected.id, run.id, view.approval.callId, decision, args);
      }
    },
    async readSource(citation: Citation) {
      if (!run || replay !== null) return;
      monitor?.record('citation_opened', { position: view.citations.indexOf(citation) + 1 });
      await engine.readSource(selected.id, run.id, citation);
    },
  };
}
