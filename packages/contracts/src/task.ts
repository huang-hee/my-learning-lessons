export type Stage12TaskScenario = 'normal' | 'timeout_once' | 'always_fail' | 'slow';

export type Stage12TaskJobStatus =
  'queued' | 'running' | 'retry_wait' | 'succeeded' | 'cancelled' | 'dead_letter';

export type Stage12TaskStatus =
  Stage12TaskJobStatus | 'planning' | 'waiting_approval' | 'rejected' | 'failed';

export interface Stage12TaskPlan {
  title: string;
  description: string;
  scenario: Stage12TaskScenario;
}

export interface Stage12TaskCreateRequest extends Stage12TaskPlan {
  workspaceId: string;
}

export interface Stage12TaskDecisionRequest {
  decision: 'approve' | 'reject';
}

export interface Stage12TaskRetryRequest {
  executionId: string;
}

export interface Stage12TaskSummary {
  runId: string;
  workspaceId: string;
  title: string;
  scenario: Stage12TaskScenario;
  status: Stage12TaskStatus;
  createdAt: string;
  updatedAt: string;
  jobId: string | null;
  ticketId: string | null;
}

export interface Stage12Task extends Stage12TaskSummary {
  description: string;
  traceId: string;
  requestId: string;
  executions: Stage12TaskExecution[];
  message: string;
}

export interface Stage12TaskExecution {
  executionId: string;
  status: Stage12TaskJobStatus;
  createdAt: string;
  attempts: Stage12TaskAttempt[];
}

export interface Stage12TaskAttempt {
  attempt: number;
  status: 'running' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled';
  startedAt: string;
  finishedAt: string | null;
  message: string;
}

export interface Stage12TaskEvent {
  seq: number;
  occurredAt: string;
  status: Stage12TaskStatus;
  message: string;
  runId: string;
  jobId: string | null;
  executionId: string | null;
  attempt: number | null;
  traceId: string;
}

export interface Stage12TaskListResponse {
  tasks: Stage12TaskSummary[];
  canWrite: boolean;
  canApprove: boolean;
}

export interface Stage12TaskResponse {
  task: Stage12Task;
}

export interface Stage12TaskEventsResponse {
  events: Stage12TaskEvent[];
}
