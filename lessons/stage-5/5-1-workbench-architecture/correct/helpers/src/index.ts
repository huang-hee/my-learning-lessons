// region records
export type Fact = 'selectedRun' | 'status' | 'evidence' | 'expanded';
export type Owner = 'router' | 'agent' | 'knowledge' | 'panel';

export interface View {
  account: string;
  runId: string;
  visit: number;
}
export interface Saved {
  account: string;
  runId: string;
  lastSeq: number;
  rows: readonly string[];
}
export interface Source {
  kbId: string;
  docId: string;
  version: number;
}
// endregion records

// region plan
export interface Plan {
  rows: string[];
  events: string;
}
// endregion plan

// region rule1
export function ownerOf(fact: Fact): Owner {
  switch (fact) {
    case 'selectedRun':
      return 'router';
    case 'status':
      return 'agent';
    case 'evidence':
      return 'knowledge';
    case 'expanded':
      return 'panel';
  }
}
// endregion rule1

// region rule2
export function restore(view: View, saved?: Saved): Plan {
  const usable = saved?.account === view.account && saved.runId === view.runId;
  const query = new URLSearchParams({ after: String(usable ? saved.lastSeq : 0) });
  return {
    rows: usable ? Array.from(saved.rows) : [],
    events: `/v1/runs/${view.runId}/events?${query.toString()}`,
  };
}
// endregion rule2

// region rule3
export function accepts(current: View, origin: View): boolean {
  return (
    current.account === origin.account &&
    current.runId === origin.runId &&
    current.visit === origin.visit
  );
}
// endregion rule3

// region rule4
export function documentPath({ kbId, docId, version }: Source): string {
  return ['', 'v1', 'knowledge-bases', kbId, 'documents', docId, version].join('/');
}
// endregion rule4
