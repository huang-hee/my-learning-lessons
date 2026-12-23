// region imports
import {
  idOf,
  toolForm,
  type ApprovalBody,
  type ApprovalKey,
  type Decision,
  type Fields,
  type Reply,
  type Review,
  type ReviewAgent,
  type Submission,
} from './contracts.ts';
import { readReviews } from './review.ts';
// endregion imports

// region body
type Prepared = { body: ApprovalBody } | { error: string };

/** 屏幕上是什么就提交什么：同意时总是带上完整的参数 */
export function buildApproval(review: Review, decision: Decision, values: Fields): Prepared {
  if (decision === 'reject') return { body: { decision } };
  for (const { name, label, max } of toolForm(review.toolName).fields) {
    const value = values[name];
    if (typeof value !== 'string' || !value.trim() || Array.from(value).length > max) {
      return { error: `${label}需要 1～${max} 个字符，且不能只包含空白。` };
    }
  }
  return { body: { decision, arguments: { ...values } } };
}
// endregion body

// region pending
export async function submitOnce<T>(
  active: Set<string>,
  id: string,
  send: () => Promise<T>,
): Promise<T | undefined> {
  if (active.has(id)) return undefined;
  active.add(id);
  try {
    return await send();
  } finally {
    active.delete(id);
  }
}
// endregion pending

// region send
const replyMessages: Record<Extract<Reply, { code: string }>['code'], string> = {
  approval_conflict: '没有采用这次提交：这个请求已经有了不同的结果。',
  run_not_waiting_approval: '没有采用这次提交：任务已经不在等待确认。',
  invalid_tool_arguments:
    '参数没有通过服务端的检查。能改的改好后重新提交；出错的那一项这里改不了，就拒绝这次请求。',
  not_found: '没有找到这个任务或工具调用。',
};

/** message 是要告诉审核人的话；null 表示决定已经生效，等事件更新页面 */
export type Outcome = { answered: boolean; message: string | null };

/** 提交决定 */
export async function sendDecision(
  agent: ReviewAgent,
  key: ApprovalKey,
  body: ApprovalBody,
): Promise<Outcome> {
  try {
    const reply = await agent.approve(key, body);
    return { answered: true, message: reply.status === 200 ? null : replyMessages[reply.code] };
  } catch {
    // 没有响应不等于没有生效。先查事件，再说能不能重试
  }
  let message: string | null = null;
  try {
    const reviews = readReviews(key.run_id, await agent.readEvents(key.run_id, 0));
    const review = reviews.find((item) => idOf(item.key) === idOf(key));
    if (review?.status === 'waiting_approval') {
      message = '没有收到响应，服务端也没有记录这次决定。可以重新提交。';
    }
  } catch {
    message = '连不上服务端，不知道决定有没有生效。网络恢复后重新提交同一个决定。';
  }
  return { answered: false, message };
}
// endregion send

// region explain
/** 生效的和我提交的不一样时，说清楚差别 */
export function explainResult(review: Review, mine: Submission | undefined): string | null {
  if (!mine || review.status === 'waiting_approval' || review.status === 'unknown') return null;
  const { body, answered } = mine;
  if (review.status === 'expired') {
    return answered
      ? '你的决定到达时已经超时，没有生效。'
      : '服务端在到期之前没有收到你的决定，没有生效。';
  }
  if (review.status === 'invalidated') {
    return answered
      ? '你的决定到达时任务已经结束，没有生效。'
      : '服务端在任务结束之前没有收到你的决定，没有生效。';
  }
  if (body.decision === 'reject') {
    return review.status === 'approved' ? '另一位审核人先同意了，你的拒绝没有生效。' : null;
  }
  if (review.status === 'rejected') return '另一位审核人先拒绝了，你的同意没有生效。';
  const sent = body.arguments ?? review.original;
  const ran = review.final ?? {};
  const same = Object.keys({ ...sent, ...ran }).every(
    (name) => JSON.stringify(sent[name]) === JSON.stringify(ran[name]),
  );
  return same ? null : '另一位审核人先同意了，执行的是他提交的参数，你的修改没有生效。';
}
// endregion explain
