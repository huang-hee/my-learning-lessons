export type Context = { id: string; owner: string; writes: string[]; dependsOn: string[] };
export function buildContextMap(): Context[] {
  return [
    { id: 'edge', owner: 'Rust', writes: ['policy_cache'], dependsOn: [] },
    {
      id: 'bff',
      owner: 'Node',
      writes: ['workspace', 'session', 'message', 'run', 'event', 'approval', 'audit'],
      dependsOn: ['edge'],
    },
    {
      id: 'knowledge',
      owner: 'Python',
      writes: ['document', 'collection', 'chunk', 'retrieval_index', 'citation'],
      dependsOn: ['bff'],
    },
    {
      id: 'task',
      owner: 'Go',
      writes: ['execution', 'attempt', 'worker_lease', 'execution_log'],
      dependsOn: ['bff'],
    },
    {
      id: 'enterprise',
      owner: 'Java',
      writes: ['connector', 'external_resource', 'sync_cursor', 'delivery_retry'],
      dependsOn: ['bff'],
    },
    {
      id: 'desktop',
      owner: 'Rust',
      writes: ['device', 'local_cache', 'offline_queue'],
      dependsOn: ['bff'],
    },
  ];
}
