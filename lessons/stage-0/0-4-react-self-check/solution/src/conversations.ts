export interface Conversation {
  id: string;
  title: string;
}

export const CONVERSATIONS: Conversation[] = [
  { id: 'c1', title: '周报润色' },
  { id: 'c2', title: '面试题整理' },
  { id: 'c3', title: '旅行计划' },
];
