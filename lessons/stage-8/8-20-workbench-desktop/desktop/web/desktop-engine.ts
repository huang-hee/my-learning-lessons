import type { Citation, Knowledge, ReportArgs } from '@workbench/contracts.ts';
import { KnowledgeError } from '@workbench/knowledge.ts';
import { project } from '@workbench/projection.ts';
import { RunEngine } from '@workbench/run-engine.ts';

type Report = ReportArgs & { id: string };
type Receipt = { report: Report; notice: 'submitted' | 'unavailable' };

declare global {
  interface Window {
    __TAURI__: { core: { invoke: <T>(command: string, args?: object) => Promise<T> } };
  }
}

export function invoke<T>(command: string, args?: object): Promise<T> {
  return window.__TAURI__.core.invoke<T>(command, args);
}

export function listReports() {
  return invoke<Report[]>('list_reports');
}

async function policy<T>(command: string, args: object, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  try {
    const result = await invoke<T>(command, args);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    signal.throwIfAborted();
    throw new KnowledgeError(
      'local_policy',
      typeof error === 'string' ? error : '无法读取本地制度。',
    );
  }
}

// #region knowledge
export const desktopKnowledge: Knowledge = {
  ask(library, question, signal) {
    return policy('ask_policy', { library, question }, signal);
  },
  document(citation: Citation, signal) {
    return policy(
      'read_policy',
      { library: citation.kbId, document: citation.doc_id, version: citation.version },
      signal,
    );
  },
};
// #endregion knowledge

export const reportSaved = 'workbench:report-saved';

export class DesktopRunEngine extends RunEngine {
  private saving = new Set<string>();
  private readonly onSavingChange?: () => void;

  constructor(knowledge: Knowledge, onSavingChange?: () => void) {
    super(knowledge);
    this.onSavingChange = onSavingChange;
  }

  isSaving(runId: string) {
    return this.saving.has(runId);
  }

  override stop(sessionId: string, runId: string) {
    if (!this.isSaving(runId)) super.stop(sessionId, runId);
  }

  async decideDesktop(
    sessionId: string,
    runId: string,
    callId: string,
    decision: 'approve' | 'reject',
    draft: ReportArgs,
  ) {
    if (this.isSaving(runId)) return;
    if (decision === 'reject') {
      super.decide(sessionId, runId, callId, decision, draft);
      return;
    }
    const run = this.getRun(sessionId);
    if (run?.id !== runId || project(runId, run.entries).approval?.callId !== callId) return;

    this.saving.add(runId);
    this.onSavingChange?.();
    let id: string | undefined;
    try {
      id = await invoke<string>('prepare_report', { action: 'save_report', draft });
      const receipt = await invoke<Receipt>('resolve_report', { id, approved: true });
      const savedDraft = { ...receipt.report, noteId: receipt.report.id };
      super.decide(sessionId, runId, callId, decision, savedDraft);
      window.dispatchEvent(new CustomEvent(reportSaved, { detail: receipt.notice }));
    } catch (error) {
      if (id) await invoke('resolve_report', { id, approved: false }).catch(() => undefined);
      throw error;
    } finally {
      this.saving.delete(runId);
      this.onSavingChange?.();
    }
  }
}
