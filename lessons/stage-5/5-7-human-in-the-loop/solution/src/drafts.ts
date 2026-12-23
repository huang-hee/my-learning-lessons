// region imports
import { idOf, type Draft, type Review } from './contracts.ts';
// endregion imports

// region drafts
/** workbench:draft:<账号>/<模块>/<对象>。账号编码之后不含 /，三段不会混在一起 */
const keyOf = (account: string, review: Review) =>
  `workbench:draft:${encodeURIComponent(account)}/approval/${idOf(review.key)}`;

/** 刷新之前改到一半的参数；没有、或者读不懂时，用 Agent 提出的参数 */
export function loadDraft(account: string, review: Review): Draft {
  const fresh: Draft = { values: review.original, editing: false };
  try {
    const saved = JSON.parse(
      localStorage.getItem(keyOf(account, review)) ?? 'null',
    ) as Draft | null;
    const complete = saved && Object.keys(review.original).every((name) => name in saved.values);
    return complete ? saved : fresh;
  } catch {
    return fresh;
  }
}

export function saveDraft(account: string, review: Review, draft: Draft): void {
  try {
    localStorage.setItem(keyOf(account, review), JSON.stringify(draft));
  } catch {
    // 存不下只影响刷新后恢复，不影响这次审批
  }
}

export function clearDraft(account: string, review: Review): void {
  localStorage.removeItem(keyOf(account, review));
}
// endregion drafts
