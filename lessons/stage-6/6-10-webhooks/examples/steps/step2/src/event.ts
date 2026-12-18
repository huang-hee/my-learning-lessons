export type PolicyEvent = {
  id: string;
  type: 'policy.published';
  library: 'travel';
  policyId: 'expense-policy';
  version: number;
};

// #region parse-event
export function parseEvent(rawBody: Buffer): PolicyEvent | null {
  let value: unknown;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(rawBody);
    value = JSON.parse(text);
  } catch {
    return null;
  }
  return isPolicyEvent(value) ? value : null;
}
// #endregion parse-event

// #region event-guard
function isPolicyEvent(value: unknown): value is PolicyEvent {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const event = value as Record<string, unknown>;
  return (
    typeof event['id'] === 'string' &&
    event['id'].trim().length > 0 &&
    event['type'] === 'policy.published' &&
    event['library'] === 'travel' &&
    event['policyId'] === 'expense-policy' &&
    typeof event['version'] === 'number' &&
    Number.isSafeInteger(event['version']) &&
    event['version'] > 0
  );
}
// #endregion event-guard
