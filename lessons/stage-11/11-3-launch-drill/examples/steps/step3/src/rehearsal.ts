export type Phase =
  'planned' | 'published' | 'monitored' | 'degraded' | 'rolled_back' | 'completed';
export type EvidenceKind = 'publish' | 'metric' | 'fault' | 'rollback' | 'complete';
export interface Evidence {
  kind: EvidenceKind;
  at: string;
  detail: string;
}
export interface Rehearsal {
  id: string;
  owner: string;
  version: string;
  targetVersion?: string;
  phase: Phase;
  metrics: Record<string, number>;
  evidence: Evidence[];
}
export function startRehearsal(input: { id: string; owner: string; version: string }): Rehearsal {
  return {
    id: input.id,
    owner: input.owner,
    version: input.version,
    phase: 'planned',
    metrics: {},
    evidence: [],
  };
}
export function recordPublish(record: Rehearsal, command: string, at: string): Rehearsal {
  return {
    ...record,
    phase: 'published',
    evidence: [...record.evidence, { kind: 'publish', at, detail: command }],
  };
}
export function recordMetric(
  record: Rehearsal,
  name: string,
  value: number,
  at: string,
): Rehearsal {
  return {
    ...record,
    phase: 'monitored',
    metrics: { ...record.metrics, [name]: value },
    evidence: [...record.evidence, { kind: 'metric', at, detail: `${name}=${value}` }],
  };
}
export function injectFailure(
  record: Rehearsal,
  component: string,
  reason: string,
  at: string,
): Rehearsal {
  if (record.phase !== 'published' && record.phase !== 'monitored' && record.phase !== 'degraded')
    throw new Error('failure requires a published release');
  return {
    ...record,
    phase: 'degraded',
    evidence: [...record.evidence, { kind: 'fault', at, detail: `${component}: ${reason}` }],
  };
}
export function rollback(record: Rehearsal, targetVersion: string, at: string): Rehearsal {
  if (record.phase !== 'degraded') throw new Error('rollback requires an injected failure');
  if (targetVersion.trim() === '') throw new Error('target version is required');
  return {
    ...record,
    phase: 'rolled_back',
    targetVersion,
    evidence: [...record.evidence, { kind: 'rollback', at, detail: `target=${targetVersion}` }],
  };
}
export function complete(record: Rehearsal, at: string): Rehearsal {
  if (record.phase !== 'rolled_back') throw new Error('complete requires a recorded rollback');
  return {
    ...record,
    phase: 'completed',
    evidence: [...record.evidence, { kind: 'complete', at, detail: 'rehearsal completed' }],
  };
}
export function audit(record: Rehearsal) {
  const kinds = new Set(record.evidence.map((item) => item.kind));
  const missing = ['publish', 'metric', 'fault', 'rollback', 'complete'].filter(
    (kind) => !kinds.has(kind as EvidenceKind),
  );
  return {
    ok: missing.length === 0 && record.phase === 'completed',
    phase: record.phase,
    missing,
    evidenceCount: record.evidence.length,
  };
}
