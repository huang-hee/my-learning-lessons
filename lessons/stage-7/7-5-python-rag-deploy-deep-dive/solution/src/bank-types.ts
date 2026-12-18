export const topics = ['python', 'rag', 'deploy'] as const;
export type Topic = (typeof topics)[number];

export interface Question {
  id: number;
  topic: Topic;
  title: string;
  scenario: string;
  evidence: string;
  answer: string;
  pitfall: string;
  followUp: string;
  followUpAnswer: string;
  retry: string;
}

export type Prompt = Pick<Question, 'id' | 'title' | 'scenario' | 'evidence'>;
export const reviewKeys = ['evidence', 'mechanism', 'boundary'] as const;
export type ReviewKey = (typeof reviewKeys)[number];
export interface Attempt {
  spoken: string;
  checked: Readonly<Record<ReviewKey, boolean>>;
}
export interface Review {
  spoken: string;
  missing: ReviewKey[];
  recommendation: string;
}
