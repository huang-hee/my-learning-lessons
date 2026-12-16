// 示例用的「模型」：把最后一条用户消息倒着念一遍，一次给一个字。真实的模型服务见 2.19。
import type { ReplyModel } from './reply-service.ts';

export const echoModel: ReplyModel = async function* ({ history, signal }) {
  const last = history.findLast((message) => message.role === 'user');
  const text = `你说的是「${last?.content ?? ''}」`;
  for (const char of text) {
    if (signal.aborted) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
    yield char;
  }
};
