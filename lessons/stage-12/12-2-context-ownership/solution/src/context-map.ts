import type { ContextRow } from './index.ts';

// region map
/** 按实际写入改好的归属表 */
export const contextMap: ContextRow[] = [
  { id: 'edge', owns: [], replicas: [] },
  { id: 'policy', owns: ['rate_window'], replicas: [] },
  {
    id: 'bff',
    owns: ['workspace', 'session', 'run_request', 'realtime_ticket', 'note', 'audit'],
    replicas: ['run_status', 'run_event', 'task_snapshot', 'receipt'],
  },
  { id: 'agent', owns: ['run_status', 'run_event', 'tool_call'], replicas: [] },
  { id: 'knowledge', owns: ['document', 'chunk', 'answer'], replicas: [] },
  { id: 'task', owns: ['task_snapshot', 'execution', 'attempt', 'lease'], replicas: [] },
  { id: 'enterprise', owns: ['connector', 'receipt', 'delivery'], replicas: [] },
  { id: 'desktop', owns: ['pending_note'], replicas: ['note'] },
];
// endregion map
