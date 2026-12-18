// 本课教学契约。知识库的读权限由调用方核验并传入。
export interface CitationKey {
  library: string;
  document: string;
  revision: number;
  clause: string;
}

export interface Citation extends CitationKey {
  excerpt: string;
}

export interface Rule {
  topic: string;
  citation: CitationKey;
  exceptionTerms: readonly string[];
}

export interface AgentTemplate {
  id: string;
  version: string;
  reviewQueue: string;
  rules: readonly Rule[];
}

export interface Request {
  topic: string;
  question: string;
  allowedLibraries: readonly string[];
}

export type ReviewReason = 'unknown-topic' | 'forbidden' | 'exception' | 'missing' | 'conflict';

export type Decision =
  { kind: 'draft'; citation: Citation } | { kind: 'review'; reason: ReviewReason; queue: string };

export interface Run {
  templateVersion: string;
  decision: Decision;
}

export interface ReplayCase {
  id: string;
  request: Request;
  expected: Decision;
}
