export type PolicyEvent = {
  id: string;
  type: 'policy.published';
  library: 'travel';
  policyId: 'expense-policy';
  version: number;
};

export function parseEvent(rawBody: Buffer): PolicyEvent | null {
  try {
    return JSON.parse(rawBody.toString('utf8')) as PolicyEvent;
  } catch {
    return null;
  }
}
