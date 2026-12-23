import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  idOf,
  type Decision,
  type Draft,
  type Review,
  type ReviewAgent,
  type Submission,
} from './contracts.ts';
import { buildApproval, sendDecision } from './decision.ts';
import { clearDraft, loadDraft, saveDraft } from './drafts.ts';

type Entry = Readonly<{
  draft?: Draft;
  sending: boolean;
  message: string | null;
  mine: Submission | undefined;
}>;
const blank: Entry = { sending: false, message: null, mine: undefined };

function createStore(agent: ReviewAgent) {
  const { account } = agent;
  let state: Readonly<Record<string, Entry>> = {};
  const listeners = new Set<() => void>();
  const get = (review: Review) => state[idOf(review.key)] ?? blank;
  function set(review: Review, change: Partial<Entry>) {
    state = { ...state, [idOf(review.key)]: { ...get(review), ...change } };
    listeners.forEach((listener) => listener());
  }

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    view: (review: Review) => {
      const entry = get(review);
      return { ...entry, draft: entry.draft ?? loadDraft(account, review) };
    },
    edit: (review: Review, draft: Draft) => {
      saveDraft(account, review, draft);
      set(review, { draft, message: null });
    },
    async decide(review: Review, decision: Decision, refresh: () => Promise<void>) {
      // store 里的值当场就更新，不用另外准备一把锁
      if (get(review).sending) return;
      const { values } = get(review).draft ?? loadDraft(account, review);
      const prepared = buildApproval(review, decision, values);
      if ('error' in prepared) return set(review, { message: prepared.error });
      const { body } = prepared;
      set(review, { sending: true, message: null, mine: { body, answered: false } });
      const { answered, message } = await sendDecision(agent, review.key, body);
      await refresh().catch(() => undefined);
      set(review, { sending: false, message, mine: { body, answered } });
    },
  };
}

export function useDecisions(
  agent: ReviewAgent,
  reviews: readonly Review[],
  refresh: () => Promise<void>,
) {
  const [store] = useState(() => createStore(agent));
  useSyncExternalStore(store.subscribe, store.getState);

  useEffect(() => {
    for (const review of reviews) {
      if (review.status !== 'waiting_approval' && review.status !== 'unknown') {
        clearDraft(agent.account, review);
      }
    }
  }, [agent, reviews]);

  return {
    entryOf: store.view,
    editDraft: store.edit,
    decide: (review: Review, decision: Decision) => store.decide(review, decision, refresh),
  };
}
