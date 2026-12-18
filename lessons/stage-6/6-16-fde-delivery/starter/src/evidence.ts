import type { Citation, Document } from './contract.ts';

export type Evidence =
  | { ok: true; limitYuan: number }
  | { ok: false; reason: 'missing_evidence' | 'conflicting_evidence' };

export function resolveEvidence(_documents: readonly Document[], _citation: Citation): Evidence {
  void _documents;
  void _citation;
  return { ok: false, reason: 'missing_evidence' };
}
