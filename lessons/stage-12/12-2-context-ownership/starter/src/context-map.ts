import type { ContextRow } from './index.ts';

// region map
/** 评审会上收到的归属表草稿。跑一遍检查，按报出来的问题改 */
export const contextMap: ContextRow[] = [
  { id: 'edge', owns: ['realtime_ticket', 'rate_window'], replicas: [] },
  { id: 'policy', owns: [], replicas: [] },
  {
    id: 'bff',
    owns: ['workspace', 'session', 'run_request', 'run_status', 'audit'],
    replicas: ['run_event', 'task_snapshot', 'receipt'],
  },
  { id: 'agent', owns: ['run_status', 'run_event', 'tool_call'], replicas: [] },
  { id: 'knowledge', owns: ['document', 'chunk', 'answer'], replicas: [] },
  { id: 'task', owns: ['execution', 'attempt', 'lease'], replicas: [] },
  { id: 'enterprise', owns: ['connector', 'receipt', 'delivery'], replicas: [] },
  { id: 'desktop', owns: ['pending_note'], replicas: ['note'] },
];
// endregion map
