import type { Citation, Knowledge, ReportArgs } from '@workbench/contracts.ts';
import { KnowledgeError } from '@workbench/knowledge.ts';
import { project } from '@workbench/projection.ts';
import { RunEngine } from '@workbench/run-engine.ts';

export type Report = ReportArgs & { id: string; savedAt: number; sources: string[] };
export type UpdateEvent =
  | { type: 'downloading'; received: number; total: number | null }
  | { type: 'verified' }
  | { type: 'installed'; version: string };
type Receipt = { report: Report; notified: boolean };
type Channel<T> = { onmessage: (message: T) => void };

declare global {
  interface Window {
    __TAURI__: {
      core: {
        invoke: <T>(command: string, args?: object) => Promise<T>;
        Channel: new <T>() => Channel<T>;
      };
    };
  }
}

const { invoke, Channel } = window.__TAURI__.core;

/** 自己的命令返回带 code 的对象，权限和参数的错误是字符串。 */
export function describe(error: unknown) {
  if (error !== null && typeof error === 'object' && 'message' in error) {
    return String(error.message);
  }
  console.error(error);
  return '桌面通信失败，详情见控制台。';
}

// region calls
export const listReports = () => invoke<{ reports: Report[]; damaged: number }>('list_reports');
export const checkUpdate = () =>
  invoke<{ version: string; notes: string | null } | null>('check_update');
export const confirmStarted = () => invoke('confirm_started');
export const restartApp = () => invoke('restart_app');

export function installUpdate(handler: (event: UpdateEvent) => void) {
  const onEvent = new Channel<UpdateEvent>();
  onEvent.onmessage = handler;
  return invoke('install_update', { onEvent });
}
// endregion calls

// region knowledge
async function local<T>(command: string, args: object, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw new KnowledgeError('local_policy', describe(error));
  } finally {
    // 等待期间用户点了停止，就当作没有结果
    signal.throwIfAborted();
  }
}

/** 和 createHttpKnowledge 同一个接口，换成调用本机命令。 */
export const desktopKnowledge: Knowledge = {
  ask: (library, question, signal) => local('ask_policy', { library, question }, signal),
  document: ({ kbId, doc_id, version }: Citation, signal) =>
    local('read_policy', { library: kbId, document: doc_id, version }, signal),
};
// endregion knowledge

export const reportSaved = 'workbench:report-saved';

/** 只改「批准」这一步：先请 Rust 保存，成功了才把决定写进时间线。 */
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

  // region approve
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
    if (run?.id !== runId) return;
    const view = project(runId, run.entries);
    if (view.approval?.callId !== callId) return;

    this.saving.add(runId);
    this.onSavingChange?.();
    try {
      const sources = view.citations.map(({ title, version }) => `${title} · 第 ${version} 版`);
      const { report, notified } = await invoke<Receipt>('save_report', {
        draft: { ...draft, sources: [...new Set(sources)] },
      });
      const saved = { ...report, noteId: report.id };
      super.decide(sessionId, runId, callId, decision, saved);
      window.dispatchEvent(new CustomEvent(reportSaved, { detail: notified }));
    } finally {
      this.saving.delete(runId);
      this.onSavingChange?.();
    }
  }
  // endregion approve
}
