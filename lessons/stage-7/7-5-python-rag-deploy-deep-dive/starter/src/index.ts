// #region imports
import { type Attempt, type Prompt, type Question, type Review, type Topic } from './bank-types.ts';
// #endregion imports

// #region prompt
export function selectQuestions(
  bank: readonly Question[],
  topic: Topic,
  fromId: number,
): Question[] {
  void topic;
  void fromId;
  return [...bank];
}

export function showPrompt(question: Question): Prompt {
  return question;
}
// #endregion prompt

// #region review
export function reviewAnswer(question: Question, attempt: Attempt): Review {
  void question;
  void attempt;
  return { spoken: '', missing: [], recommendation: '' };
}
// #endregion review
