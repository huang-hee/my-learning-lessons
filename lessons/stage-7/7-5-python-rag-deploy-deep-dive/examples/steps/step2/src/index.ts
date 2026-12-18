// #region imports
import {
  reviewKeys,
  type Attempt,
  type Prompt,
  type Question,
  type Review,
  type Topic,
} from './bank-types.ts';
// #endregion imports

// #region prompt
export function selectQuestions(
  bank: readonly Question[],
  topic: Topic,
  fromId: number,
): Question[] {
  return bank
    .filter((question) => question.topic === topic && question.id >= fromId)
    .sort((left, right) => left.id - right.id);
}

export function showPrompt(question: Question): Prompt {
  const { id, title, scenario, evidence } = question;
  return { id, title, scenario, evidence };
}
// #endregion prompt

// #region review
export function reviewAnswer(question: Question, attempt: Attempt): Review {
  const missing = reviewKeys.filter((key) => !attempt.checked[key]);
  return {
    spoken: attempt.spoken,
    missing,
    recommendation: missing.length ? question.retry : question.followUp,
  };
}
// #endregion review
