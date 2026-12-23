import {
  type ApprovalBody,
  type ApprovalKey,
  type Decision,
  type Fields,
  type Review,
  type ReviewAgent,
  type Submission,
} from './contracts.ts';

type Prepared = { body: ApprovalBody } | { error: string };

/** 第 2 步：点下按钮时要提交的内容 */
export function buildApproval(review: Review, decision: Decision, values: Fields): Prepared {
  void review;
  void values;
  return { body: { decision } };
}

/** 第 2 步：同一项审批还在提交时，不再发第二次 */
export async function submitOnce<T>(
  active: Set<string>,
  id: string,
  send: () => Promise<T>,
): Promise<T | undefined> {
  void active;
  void id;
  return send();
}

/** message 是要告诉审核人的话；null 表示决定已经生效 */
export type Outcome = { answered: boolean; message: string | null };

/** 第 2 步：提交决定 */
export async function sendDecision(
  agent: ReviewAgent,
  key: ApprovalKey,
  body: ApprovalBody,
): Promise<Outcome> {
  try {
    const reply = await agent.approve(key, body);
    return { answered: true, message: reply.status === 200 ? null : '提交失败。' };
  } catch {
    return { answered: false, message: '提交失败。' };
  }
}

/** 第 2 步：生效的和我提交的不一样时，说清楚差别 */
export function explainResult(review: Review, mine: Submission | undefined): string | null {
  void review;
  void mine;
  return null;
}
