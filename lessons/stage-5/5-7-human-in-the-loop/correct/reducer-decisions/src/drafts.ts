import { idOf, type Draft, type Review } from './contracts.ts';

const keyOf = (account: string) => `review-drafts:${account}`;
type Saved = Record<string, Draft | undefined>;

function readAll(account: string): Saved {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(keyOf(account)) ?? '{}');
    return typeof all === 'object' && all !== null ? (all as Saved) : {};
  } catch {
    return {};
  }
}

export function loadDraft(account: string, review: Review): Draft {
  return readAll(account)[idOf(review.key)] ?? { values: review.original, editing: false };
}

export function saveDraft(account: string, review: Review, draft: Draft): void {
  localStorage.setItem(
    keyOf(account),
    JSON.stringify({ ...readAll(account), [idOf(review.key)]: draft }),
  );
}

export function clearDraft(account: string, review: Review): void {
  const { [idOf(review.key)]: gone, ...rest } = readAll(account);
  if (gone) localStorage.setItem(keyOf(account), JSON.stringify(rest));
}
