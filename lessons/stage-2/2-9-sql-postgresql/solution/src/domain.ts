// 出自 2.7 分层与依赖注入（lessons/stage-2/2-7-layering-di/solution/src/domain.ts），原样带过来。
// 会话服务的领域类型：各层都用它，它不依赖任何一层。字段与 2.19 规格一致，时间是 UTC 的 ISO 8601 字符串。

// region domain
export interface ChatSession {
  id: string;
  ownerId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}
// endregion domain
