// #region 请求与证据
export type Check = {
  subject: string;
  nightlyYuan?: number;
  exception?: boolean;
};

export type Citation = {
  kbId: string;
  docId: string;
  version: number;
  start: number;
  end: number;
  quote: string;
};
// #endregion 请求与证据

export type Document = Pick<Citation, 'kbId' | 'docId' | 'version'> & { markdown: string };
export type Release = { id: string; citation: Citation };

export type Actor = 'clerk' | 'reviewer' | 'owner' | 'visitor';

export const actsInTravel = (actor: Actor | undefined): boolean =>
  actor === 'clerk' || actor === 'reviewer';

export type ManualReason =
  | 'unsupported_subject'
  | 'missing_amount'
  | 'exception'
  | 'missing_evidence'
  | 'conflicting_evidence';

export type Review = {
  id: string;
  status: 'draft' | 'approved' | 'rejected';
  releaseId: string;
  epoch: number;
  evidence: Citation;
  amountYuan: number;
  limitYuan: number;
  outcome: 'within_limit' | 'over_limit';
};

export type Active = { releaseId: string; epoch: number };

type EventKind = 'manual' | 'draft' | 'approved' | 'rejected' | 'promoted' | 'rolled_back';
export type AuditEvent = {
  sequence: number;
  kind: EventKind;
  actor: Actor;
  releaseId: string;
  epoch: number;
  reviewId?: string;
  reason?: ManualReason;
};

export type Result =
  | { status: 200; body: Review | Active | { events: readonly AuditEvent[] } }
  | { status: 201; body: Review }
  | { status: 202; body: { status: 'manual'; reason: ManualReason; queue: 'travel-ops' } }
  | { status: 400 | 403 | 404 | 409 | 413 | 500 | 501; body: { error: string } };

export function failure(
  status: Extract<Result, { body: { error: string } }>['status'],
  error: string,
): Result {
  return { status, body: { error } };
}

export interface Desk {
  active(): Result;
  check(actor: Actor | undefined, input: Check): Result;
  decide(actor: Actor | undefined, id: string, decision: 'approve' | 'reject'): Result;
  promote(actor: Actor | undefined, id: string): Result;
  rollback(actor: Actor | undefined): Result;
  audit(actor: Actor | undefined): Result;
}
