import type { EnterpriseSystem, Gateway, KnowledgeBase, WorkbenchDeps } from './contract.ts';

export const calls: string[] = [];
export const gateway: Gateway = {
  startRun(requestId, input) {
    calls.push(`gateway:${requestId}`);
    return { runId: `run-${requestId}`, output: `agent:${input}` };
  },
};
export const knowledge: KnowledgeBase = {
  search(query) {
    calls.push(`knowledge:${query}`);
    return query.includes('报销')
      ? { title: 'expense-policy v2', quote: '住宿每晚最高报销 650 元。' }
      : undefined;
  },
};
export const enterprise: EnterpriseSystem = {
  createApproval(requestId, input) {
    calls.push(`approval:${requestId}:${input}`);
    return { approvalId: `approval-${requestId}` };
  },
  sendWebhook(requestId, approvalId) {
    calls.push(`webhook:${requestId}:${approvalId}`);
  },
};
export const deps: WorkbenchDeps = { gateway, knowledge, enterprise };
