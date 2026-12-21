export type Context = { id: string; owner: string; writes: string[]; dependsOn: string[] };
export function buildContextMap(): Context[] {
  return [
    { id: 'edge', owner: 'Rust', writes: ['policy_cache'], dependsOn: [] },
    { id: 'bff', owner: 'Node', writes: ['workspace', 'run'], dependsOn: ['edge'] },
    { id: 'knowledge', owner: 'Python', writes: ['workspace'], dependsOn: ['bff'] },
    { id: 'task', owner: 'Go', writes: ['run'], dependsOn: ['bff'] },
    { id: 'enterprise', owner: 'Java', writes: ['run'], dependsOn: ['bff'] },
    { id: 'desktop', owner: 'Rust', writes: ['device'], dependsOn: ['bff'] },
  ];
}
