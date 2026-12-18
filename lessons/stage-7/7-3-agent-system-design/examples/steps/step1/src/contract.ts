export interface EvidenceKey {
  kbId: string;
  docId: string;
  version: number;
}

export interface Document extends EvidenceKey {
  text: string;
}

export interface Citation extends EvidenceKey {
  start: number;
  end: number;
  quote: string;
}

// 这里的权限和版本由服务端解析，不能直接用浏览器传来的值。
export interface DraftRequest extends EvidenceKey {
  allowedKbIds: readonly string[];
  exception: boolean;
}

export type Draft =
  | { status: 'draft'; limitYuan: number; citation: Citation }
  | { status: 'handoff'; reason: 'unavailable' | 'exception' | 'no_evidence' | 'conflict' };

export interface Trace {
  intakeMs: number;
  singleMs: number;
  policyMs: number;
  exceptionMs: number;
  finishMs: number;
}

export type Route = 'single' | 'serial' | 'parallel';

export interface Summary {
  rawP95Ms: number | null;
  replyP95Ms: number | null;
  completeByDeadline: number;
  total: number;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}
