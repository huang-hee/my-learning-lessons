import type { Draft, Review } from './contracts.ts';

/** 第 4 步：刷新之前改到一半的参数；没有、或者读不懂时，用 Agent 提出的参数 */
export function loadDraft(account: string, review: Review): Draft {
  void account;
  return { values: review.original, editing: false };
}

/** 第 4 步：每次改动都存下来 */
export function saveDraft(account: string, review: Review, draft: Draft): void {
  void account;
  void review;
  void draft;
}

/** 第 4 步：决定生效之后调用 */
export function clearDraft(account: string, review: Review): void {
  void account;
  void review;
}
