import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Citation, ReportArgs } from './contracts.ts';
import { demoKnowledge, sessions } from './demo-knowledge.ts';
import { createHttpKnowledge } from './knowledge.ts';
import { initialView, project } from './projection.ts';
import { emptySource, RunEngine } from './run-engine.ts';

declare const __WORKBENCH_GATEWAY__: 'demo' | 'http';
const gateway = typeof __WORKBENCH_GATEWAY__ === 'undefined' ? 'demo' : __WORKBENCH_GATEWAY__;

export function useWorkbench() {
  const [engine] = useState(
    () => new RunEngine(gateway === 'http' ? createHttpKnowledge() : demoKnowledge),
  );
  const [sessionId, setSessionId] = useState(sessions[0].id);
  const [replay, setReplay] = useState<number | null>(null);
  useSyncExternalStore(engine.subscribe, engine.getRevision);
  useEffect(() => () => engine.dispose(), [engine]);

  const selected = sessions.find((session) => session.id === sessionId) ?? sessions[0];
  const run = engine.getRun(selected.id);
  const entries = run?.entries ?? [];
  const view = run ? project(run.id, entries, replay ?? Infinity) : initialView();

  return {
    gateway,
    sessions,
    selected,
    view,
    events: entries
      .filter(({ event }) => event.seq <= (replay ?? Infinity))
      .map(({ event }) => event),
    eventCount: entries.length,
    source: replay === null ? engine.getSource(selected.id) : emptySource,
    replay,
    setReplay,
    selectSession(id: string) {
      if (id === selected.id || !sessions.some((session) => session.id === id)) return;
      engine.clearSource(selected.id);
      setSessionId(id);
      setReplay(null);
    },
    async start(question: string) {
      if (replay === null) await engine.start(selected, question);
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
      if (run && replay === null) await engine.readSource(selected.id, run.id, citation);
    },
  };
}
