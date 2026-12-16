// region types
import type { ChatMessage } from './domain.ts';
import { AppError } from './errors.ts';
import type { SessionRepository } from './session-repository.ts';
import type { SessionService } from './session-service.ts';

/** 模型：给它对话历史，它一段段吐出回复的文字 */
export type ReplyModel = (input: {
  history: ChatMessage[];
  signal: AbortSignal;
}) => AsyncIterable<string>;

export interface ReplyServiceDeps {
  sessions: SessionService;
  repository: SessionRepository;
  model: ReplyModel;
}

// endregion types

// region start
export function createReplyService({ sessions, repository, model }: ReplyServiceDeps) {
  // 正在生成回复的会话。只在这个进程里有效，多个实例要共用时放到 Redis（2.12）
  const busy = new Set<string>();

  return {
    /** 先做完所有检查再返回流：检查失败时还能返回普通的错误响应 */
    async start(ownerId: string, sessionId: string, signal: AbortSignal) {
      await sessions.get(ownerId, sessionId);
      if (busy.has(sessionId)) {
        throw new AppError('session_busy', '这个会话正在生成回复，等它结束再试', 409);
      }
      // 检查和占用之间没有 await，两个同时到达的请求不会都通过
      busy.add(sessionId);
      const release = () => busy.delete(sessionId);
      // 客户端在流开始之前就断开时，生成器一次都没运行，finally 不会执行，靠它释放
      signal.addEventListener('abort', release, { once: true });
      let history: ChatMessage[];
      try {
        history = await repository.listMessages(sessionId);
      } catch (error) {
        release();
        throw error;
      }
      // endregion start

      // region stream
      return (async function* () {
        try {
          let text = '';
          for await (const chunk of model({ history, signal })) {
            text += chunk;
            yield chunk;
          }
          if (text !== '') {
            await sessions.addMessage(ownerId, sessionId, { role: 'assistant', content: text });
          }
        } finally {
          release();
        }
      })();
    },
  };
}

export type ReplyService = ReturnType<typeof createReplyService>;
// endregion stream
