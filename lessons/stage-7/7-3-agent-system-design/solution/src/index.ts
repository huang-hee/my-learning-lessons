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
  // #region evidence
  const codePoints = [...document.text];
  const supported = new Map<number, Citation>();

  for (const candidate of candidates) {
    const { start, end, quote } = candidate;
    if (!sameKey(candidate, document)) continue;
    if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
    if (start < 0 || end <= start || end > codePoints.length) continue;
    if (codePoints.slice(start, end).join('') !== quote) continue;

    const match = /^住宿每晚最高报销 ([1-9][0-9]*) 元。$/u.exec(quote);
    if (!match) continue;
    const limitYuan = Number(match[1]);
    if (!Number.isSafeInteger(limitYuan)) continue;
    supported.set(limitYuan, candidate);
  }

  if (supported.size > 1) return { status: 'handoff', reason: 'conflict' };
  for (const [limitYuan, citation] of supported) {
    return { status: 'draft', limitYuan, citation };
  }
  return { status: 'handoff', reason: 'no_evidence' };
  // #endregion evidence
}

// #region latency
function percentile95(values: readonly number[]): number | null {
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.ceil(0.95 * ordered.length) - 1] ?? null;
}

export function summarize(traces: readonly Trace[], route: Route, deadlineMs: number): Summary {
  const full = traces.map((trace) => {
    const { policyMs, exceptionMs, intakeMs, finishMs, singleMs } = trace;
    const middle =
      route === 'single'
        ? singleMs
        : route === 'serial'
          ? policyMs + exceptionMs
          : Math.max(policyMs, exceptionMs);
    return intakeMs + middle + finishMs;
  });
  return {
    rawP95Ms: percentile95(full),
    replyP95Ms: percentile95(full.map((ms) => Math.min(ms, deadlineMs))),
    completeByDeadline: full.filter((ms) => ms <= deadlineMs).length,
    total: full.length,
  };
}
// #endregion latency

// #region cost
export function costMicroyuan(
  calls: readonly Usage[],
  inputRate: number,
  outputRate: number,
): number {
  return calls.reduce(
    (total, { inputTokens, outputTokens }) =>
      total + inputTokens * inputRate + outputTokens * outputRate,
    0,
  );
}
// #endregion cost
