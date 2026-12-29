export const topics = ['python', 'rag', 'deploy', 'later'] as const;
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
  /** 答不上来时回看哪几节 */
  revisit: readonly string[];
  /** 能复现这条证据的脚本，在课程目录的 examples 里 */
  run?: string;
}

export const reviewKeys = ['evidence', 'mechanism', 'boundary'] as const;
export type ReviewKey = (typeof reviewKeys)[number];
