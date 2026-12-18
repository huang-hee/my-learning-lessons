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
  through: number;
  entries: readonly string[];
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
  const owners: Record<Fact, Owner> = {
    selectedRun: 'router',
    status: 'agent',
    evidence: 'knowledge',
    expanded: 'panel',
  };
  return owners[fact];
}
// endregion rule1

// region rule2
export function restore(view: View, saved?: Saved): Plan {
  const snapshot =
    saved?.account === view.account && saved.runId === view.runId ? saved : undefined;
  return {
    rows: [...(snapshot?.entries ?? [])],
    events: `/v1/runs/${view.runId}/events?after=${snapshot?.through ?? 0}`,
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
export function documentPath(source: Source): string {
  return `/v1/knowledge-bases/${source.kbId}/documents/${source.docId}/${source.version}`;
}
// endregion rule4
