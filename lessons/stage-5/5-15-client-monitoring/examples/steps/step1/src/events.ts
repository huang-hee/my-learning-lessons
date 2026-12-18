export const COLLECT = '/__monitor/events';
export const STATUS = '/__monitor/status';
export const POLICY = '/__monitor/policy';

export const KINDS = {
  workspace_ready: 'log',
  citation_opened: 'action',
  policy_lookup_failed: 'log',
  runtime_error: 'error',
  promise_rejection: 'error',
  policy_lookup: 'performance',
} as const;

export type EventName = keyof typeof KINDS;
export type Report = {
  [Name in EventName]: {
    id: string;
    name: Name;
    kind: (typeof KINDS)[Name];
  } & (Name extends 'policy_lookup' ? { durationMs: number } : object);
}[EventName];

export interface ReceiverStatus {
  failing: boolean;
  requests: number;
  accepted: number;
  rejected: number;
  recent: Report[];
}

export const LIMIT = { queue: 40, batch: 8, durationMs: 60_000 };
