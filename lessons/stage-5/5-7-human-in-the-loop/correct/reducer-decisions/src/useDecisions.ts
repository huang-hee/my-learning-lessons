import { useEffect, useReducer, useRef } from 'react';
import {
  idOf,
  type ApprovalBody,
  type Decision,
  type Draft,
  type Review,
  type ReviewAgent,
  type Submission,
} from './contracts.ts';
import { buildApproval, sendDecision, type Outcome } from './decision.ts';
import { clearDraft, loadDraft, saveDraft } from './drafts.ts';

type Entry = {
  draft: Draft | null;
  phase: 'idle' | 'sending';
  message: string | null;
  mine: Submission | undefined;
};
type State = ReadonlyMap<string, Entry>;
type Action = { id: string } & (
  | { type: 'edited'; draft: Draft }
  | { type: 'refused'; message: string }
  | { type: 'sent'; body: ApprovalBody }
  | { type: 'settled'; body: ApprovalBody; outcome: Outcome }
);

const idle: Entry = { draft: null, phase: 'idle', message: null, mine: undefined };

function change(entry: Entry, action: Action): Entry {
  switch (action.type) {
    case 'edited':
      return { ...entry, draft: action.draft, message: null };
    case 'refused':
      return { ...entry, message: action.message };
    case 'sent':
      return {
        ...entry,
        phase: 'sending',
        message: null,
        mine: { body: action.body, answered: false },
      };
    case 'settled': {
      const { answered, message } = action.outcome;
      return { ...entry, phase: 'idle', message, mine: { body: action.body, answered } };
    }
  }
}

function reduce(state: State, action: Action): State {
  return new Map(state).set(action.id, change(state.get(action.id) ?? idle, action));
}

export function useDecisions(
  agent: ReviewAgent,
  reviews: readonly Review[],
  refresh: () => Promise<void>,
) {
  const [state, dispatch] = useReducer(reduce, new Map() as State);
  const running = useRef<Record<string, Promise<void> | undefined>>({});

  useEffect(() => {
    reviews
      .filter(({ status }) => !['waiting_approval', 'unknown'].includes(status))
      .forEach((review) => clearDraft(agent.account, review));
  }, [agent, reviews]);

  const draftOf = (review: Review) =>
    state.get(idOf(review.key))?.draft ?? loadDraft(agent.account, review);

  async function send(review: Review, body: ApprovalBody) {
    const id = idOf(review.key);
    dispatch({ id, type: 'sent', body });
    const outcome = await sendDecision(agent, review.key, body);
    await refresh().catch(() => undefined);
    dispatch({ id, type: 'settled', body, outcome });
  }

  return {
    entryOf(review: Review) {
      const { phase, message, mine } = state.get(idOf(review.key)) ?? idle;
      return { draft: draftOf(review), sending: phase === 'sending', message, mine };
    },
    editDraft(review: Review, draft: Draft) {
      saveDraft(agent.account, review, draft);
      dispatch({ id: idOf(review.key), type: 'edited', draft });
    },
    async decide(review: Review, decision: Decision) {
      const id = idOf(review.key);
      const prepared = buildApproval(review, decision, draftOf(review).values);
      if ('error' in prepared) {
        dispatch({ id, type: 'refused', message: prepared.error });
        return;
      }
      running.current[id] ??= send(review, prepared.body).finally(() => {
        running.current[id] = undefined;
      });
      await running.current[id];
    },
  };
}
