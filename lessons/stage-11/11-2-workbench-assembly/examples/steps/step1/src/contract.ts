export type Flow = 'chat' | 'knowledge' | 'enterprise';
export type ResultStatus = 'completed' | 'needs_approval' | 'failed';

export interface Request {
  requestId: string;
  userId: string;
  flow: Flow;
  input: string;
}

export interface TraceEvent {
  component: 'gateway' | 'agent' | 'knowledge' | 'desktop' | 'enterprise';
  action: string;
  requestId: string;
}

export interface Result {
  requestId: string;
  flow: Flow;
  status: ResultStatus;
  output: string;
  trace: TraceEvent[];
}

export interface Gateway {
  startRun(requestId: string, input: string): { runId: string; output: string };
}

export interface KnowledgeBase {
  search(query: string): { title: string; quote: string } | undefined;
}

export interface EnterpriseSystem {
  createApproval(requestId: string, input: string): { approvalId: string };
  sendWebhook(requestId: string, approvalId: string): void;
}

export interface WorkbenchDeps {
  gateway: Gateway;
  knowledge: KnowledgeBase;
  enterprise: EnterpriseSystem;
}
