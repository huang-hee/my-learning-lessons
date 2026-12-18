// #region imports
import { type Attempt, type Prompt, type Question, type Review, type Topic } from './bank-types.ts';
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
  void question;
  void attempt;
  return { spoken: '', missing: [], recommendation: '' };
}
// #endregion review
