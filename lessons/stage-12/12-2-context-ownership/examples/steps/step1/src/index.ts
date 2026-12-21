export type Context = { id: string; owner: string; writes: string[]; dependsOn: string[] };
export function buildContextMap(): Context[] {
  return [
    { id: 'edge', owner: 'Rust', writes: ['policy_cache'], dependsOn: [] },
    { id: 'bff', owner: '', writes: [], dependsOn: ['edge'] },
  ];
}
