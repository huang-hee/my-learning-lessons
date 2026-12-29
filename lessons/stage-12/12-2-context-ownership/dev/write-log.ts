import type { WriteOp } from '../solution/src/index.ts';

// region write-log
/** 照着各服务的源码记下来的写入：谁在什么时候往自己的库或内存里写了什么 */
export const writeLog: WriteOp[] = [
  { service: 'policy', fact: 'rate_window', runId: '-', sync: false },
  { service: 'bff', fact: 'workspace', runId: '-', sync: false },
  { service: 'bff', fact: 'session', runId: '-', sync: false },
  { service: 'knowledge', fact: 'document', runId: '-', sync: false },
  { service: 'knowledge', fact: 'chunk', runId: '-', sync: false },
  { service: 'knowledge', fact: 'answer', runId: 'run-41', sync: false },
  { service: 'bff', fact: 'run_request', runId: 'run-41', sync: false },
  { service: 'agent', fact: 'run_status', runId: 'run-41', sync: false },
  { service: 'agent', fact: 'run_event', runId: 'run-41', sync: false },
  { service: 'bff', fact: 'run_status', runId: 'run-41', sync: true },
  { service: 'bff', fact: 'run_event', runId: 'run-41', sync: true },
  { service: 'bff', fact: 'realtime_ticket', runId: 'run-41', sync: false },
  { service: 'agent', fact: 'tool_call', runId: 'run-42', sync: false },
  { service: 'task', fact: 'task_snapshot', runId: 'run-42', sync: false },
  { service: 'task', fact: 'execution', runId: 'run-42', sync: false },
  { service: 'task', fact: 'attempt', runId: 'run-42', sync: false },
  { service: 'task', fact: 'lease', runId: 'run-42', sync: false },
  { service: 'bff', fact: 'task_snapshot', runId: 'run-42', sync: true },
  { service: 'enterprise', fact: 'connector', runId: '-', sync: false },
  { service: 'enterprise', fact: 'receipt', runId: 'run-42', sync: false },
  { service: 'enterprise', fact: 'delivery', runId: 'run-42', sync: false },
  { service: 'bff', fact: 'receipt', runId: 'run-42', sync: true },
  { service: 'bff', fact: 'audit', runId: 'run-42', sync: false },
  { service: 'desktop', fact: 'pending_note', runId: 'run-42', sync: false },
  { service: 'bff', fact: 'note', runId: 'run-42', sync: false },
  { service: 'desktop', fact: 'note', runId: 'run-42', sync: true },
];
// endregion write-log
