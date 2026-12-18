import type { ReplayCase, Request, Run } from './contracts.ts';

export interface Feedback {
  id: string;
  kind: 'access' | 'evidence' | 'missed-exception' | 'training';
  observed: Run;
}

export type Route = 'access-owner' | 'policy-owner' | 'template-owner' | 'trainer';

export interface ConfirmedException {
  report: Feedback;
  // 人工重写的最小复现。只用教学问句，不附原会话、个人资料或访问令牌。
  request: Request;
}

// #region route
export function routeFeedback(feedback: Feedback): Route {
  void feedback;
  return 'trainer';
}
// #endregion route

// #region replay
export function toReplayCase(
  feedback: ConfirmedException,
  reviewQueue: string,
): ReplayCase | undefined {
  void feedback;
  void reviewQueue;
  return undefined;
}
// #endregion replay
