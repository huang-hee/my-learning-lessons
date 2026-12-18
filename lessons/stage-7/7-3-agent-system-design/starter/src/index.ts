import type {
  Citation,
  Document,
  Draft,
  DraftRequest,
  EvidenceKey,
  Route,
  Summary,
  Trace,
  Usage,
} from './contract.ts';

function sameKey(left: EvidenceKey, right: EvidenceKey): boolean {
  return left.kbId === right.kbId && left.docId === right.docId && left.version === right.version;
}

export function prepareDraft(
  request: DraftRequest,
  documents: readonly Document[],
  candidates: readonly Citation[],
): Draft {
  if (!request.allowedKbIds.includes(request.kbId))
    return { status: 'handoff', reason: 'unavailable' };
  if (request.exception) return { status: 'handoff', reason: 'exception' };
  const document = documents.find((item) => sameKey(item, request));
  if (!document) return { status: 'handoff', reason: 'unavailable' };
  void candidates;
  return { status: 'handoff', reason: 'no_evidence' };
}

export function summarize(traces: readonly Trace[], route: Route, deadlineMs: number): Summary {
  void route;
  void deadlineMs;
  return { rawP95Ms: null, replyP95Ms: null, completeByDeadline: 0, total: traces.length };
}

export function costMicroyuan(
  calls: readonly Usage[],
  inputRate: number,
  outputRate: number,
): number {
  void calls;
  void inputRate;
  void outputRate;
  return 0;
}
