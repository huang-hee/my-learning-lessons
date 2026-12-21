import type {
  Stage12EnterpriseDecision,
  Stage12EnterpriseReceipt,
  Stage12EnterpriseScenario,
  Stage12EnterpriseWebhookRequest,
} from '@mll/contracts';

export const enterpriseSample = { ticketId: 'WO-1001', title: '上海住宿超标复核' };
export const enterpriseWebhookPath = '/v1/webhooks/enterprise';

export type EnterpriseReceipt = Omit<Stage12EnterpriseReceipt, 'localStatus' | 'audit'>;

export function isEnterpriseDecision(value: unknown): value is Stage12EnterpriseDecision {
  return value === 'APPROVED' || value === 'REJECTED';
}

export function isEnterpriseScenario(value: unknown): value is Stage12EnterpriseScenario {
  return value === 'normal' || value === 'fail_once' || value === 'always_fail';
}

export function isEnterpriseTraceId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) && !/^0+$/.test(value);
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function enterpriseEventIdentity(
  value: EnterpriseReceipt | Stage12EnterpriseWebhookRequest,
): string {
  return JSON.stringify([
    value.workspaceId,
    value.runId,
    value.ticketId,
    value.externalId,
    value.customerId,
    value.decision,
    value.scenario,
    value.traceId,
  ]);
}
