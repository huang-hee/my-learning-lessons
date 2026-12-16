// 取自 2.5 的 src/model.ts
// region types
/** 对话里的一条消息，和 1.7 的对话页发来的格式一样 */
export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * 模型：按对话历史一片片生成回复。
 * signal 被取消时要尽快停下：真实的模型客户端会把它交给 fetch，取消就是断开发给模型服务的请求。
 */
export type ChatModel = (messages: ChatTurn[], signal: AbortSignal) => AsyncIterable<string>;
// endregion types
