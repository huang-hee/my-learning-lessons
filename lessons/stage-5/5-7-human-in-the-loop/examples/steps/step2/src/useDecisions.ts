// 把提交决定要做的几件事串起来。这个文件是现成的，练习里不用改。

// region imports
import { useEffect, useRef, useState } from 'react';
import {
  idOf,
  type Decision,
  type Draft,
  type Review,
  type ReviewAgent,
  type Submission,
} from './contracts.ts';
import { clearDraft, loadDraft, saveDraft } from './drafts.ts';
import { buildApproval, sendDecision, submitOnce } from './decision.ts';
// endregion imports

// region state
/** 页面自己的状态。每一项都按审批键存，切换任务不会串 */
type Entry = {
  draft?: Draft;
  sending?: boolean;
  message?: string | null;
  /** 最近一次提交的内容，用来和生效的结果比较 */
  mine?: Submission;
};

export function useDecisions(
  agent: ReviewAgent,
  reviews: readonly Review[],
  refresh: () => Promise<void>,
) {
  const { account } = agent;
  const [entries, setEntries] = useState<Readonly<Record<string, Entry>>>({});
  const active = useRef(new Set<string>());
  const patch = (id: string, change: Entry) =>
    setEntries((current) => ({ ...current, [id]: { ...current[id], ...change } }));
  // endregion state

  // region draft
  useEffect(() => {
    for (const review of reviews) {
      const open = review.status === 'waiting_approval' || review.status === 'unknown';
      if (!open) clearDraft(account, review);
    }
  }, [account, reviews]);

  function editDraft(review: Review, draft: Draft) {
    saveDraft(account, review, draft);
    patch(idOf(review.key), { draft, message: null });
  }
  // endregion draft

  // region decide
  async function decide(review: Review, decision: Decision) {
    const id = idOf(review.key);
    const draft = entries[id]?.draft ?? loadDraft(account, review);
    const prepared = buildApproval(review, decision, draft.values);
    if ('error' in prepared) return patch(id, { message: prepared.error });
    const { body } = prepared;
    await submitOnce(active.current, id, async () => {
      patch(id, { sending: true, message: null, mine: { body, answered: false } });
      const { answered, message } = await sendDecision(agent, review.key, body);
      // 读到最新的事件再放开按钮，中间不会闪回「等待确认」
      await refresh().catch(() => {});
      patch(id, { sending: false, message, mine: { body, answered } });
    });
  }
  // endregion decide

  // region view
  function entryOf(review: Review) {
    const {
      draft = loadDraft(account, review),
      sending = false,
      message = null,
      mine,
    } = entries[idOf(review.key)] ?? {};
    return { draft, sending, message, mine };
  }

  return { entryOf, editDraft, decide };
}
// endregion view
