export type PolicyEvent = {
  id: string;
  type: 'policy.published';
  library: 'travel';
  policyId: 'expense-policy';
  version: number;
};

export function parseEvent(rawBody: Buffer): PolicyEvent | null {
  return JSON.parse(rawBody.toString('utf8')) as PolicyEvent;
}
