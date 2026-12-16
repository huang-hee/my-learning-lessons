// 描述全链路用的固定词汇：节点、连线上传的东西、任务事件。pipeline.ts 只能从这里选。
// 你不用改这个文件。

// region nodes
/** 链路上的节点。最后两个是干扰项：用了不一定错，但判题要求的环节不能靠它们完成 */
export const NODES = {
  user: '用户',
  web: '浏览器里的界面',
  agent: 'Agent 服务',
  store: '数据库',
  model: '模型服务',
  tools: '工具',
  'browser-storage': '浏览器的本地存储',
  'model-memory': '模型自己的记忆',
} as const;

export type NodeId = keyof typeof NODES;
// endregion nodes

// region carries
/** 一条连线上传的是什么 */
export const CARRIES = {
  /** 用户输入的问题 */
  input: '提问',
  /** 界面请 Agent 服务开始一个任务 */
  'start-run': '发起任务',
  /** 会话里的消息：写入，或读出来作为上下文 */
  messages: '会话记录',
  /** 把对话记录和可用的工具交给模型 */
  'model-request': '请求模型',
  /** 模型的流式回复：一段文字，或要调用的工具和参数 */
  'model-reply': '模型回复',
  'tool-call': '执行工具',
  'tool-result': '工具结果',
  /** 一个任务事件，要写明是哪一种；写入、读出还是推送，看 from 和 to */
  event: '事件',
  /** 界面显示给用户：回复、确认卡片 */
  display: '显示',
  /** 用户点了批准或拒绝 */
  decision: '用户的决定',
  /** 界面把用户的决定提交给服务 */
  approval: '提交决定',
  /** 断线后重连，带上收到的最后一个序号 */
  reconnect: '重连',
} as const;

export type Carries = keyof typeof CARRIES;
// endregion carries

// region events
/** Agent 服务记录的 11 种任务事件，与 projects/agent-core/spec 一致 */
export const EVENT_TYPES = [
  'run.started',
  'message.delta',
  'message.completed',
  'tool.requested',
  'tool.approval_required',
  'tool.approval_resolved',
  'tool.completed',
  'tool.failed',
  'run.completed',
  'run.failed',
  'run.cancelled',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];
// endregion events

// region hop
/** 一次传递：谁把什么交给谁。传的是任务事件时，要写明是哪一种 */
export type Hop =
  | { from: NodeId; to: NodeId; carries: Exclude<Carries, 'event'>; note?: string }
  | { from: NodeId; to: NodeId; carries: 'event'; event: EventType; note?: string };
// endregion hop
