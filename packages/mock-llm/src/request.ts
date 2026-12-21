import {
  KNOWLEDGE_NOTE_MARKER,
  KNOWLEDGE_NOTE_SCENARIO,
  parseKnowledgeNoteArguments,
} from './knowledge-note.ts';
import { scenarios, type Scenario, type ScenarioContext, type ToolResult } from './scenarios.ts';
import {
  TASK_TICKET_MARKER,
  TASK_TICKET_SCENARIO,
  parseTaskTicketArguments,
} from './task-ticket.ts';

const SCENARIO_MARKER = /\[\[scenario:([a-z0-9-]+)\]\]/;

export interface ParsedRequest {
  scenario: Scenario;
  context: ScenarioContext;
  model: string;
  stream: boolean;
  includeUsage: boolean;
  /** 所有消息文字的字符数，用来生成可重复的用量数字。 */
  promptCharacters: number;
  /** 最后一条 user 消息的文字，测试用它找到自己发起的请求。 */
  lastUserText: string;
}

export class RequestError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface Message {
  role: string;
  content: unknown;
  toolCallId: string | undefined;
}

/**
 * 只看请求里的 messages 决定场景和步骤，服务本身不保存任何状态：
 * 被测服务重启、并发请求、重复请求都得到同样的结果。
 */
export function parseChatRequest(body: unknown): ParsedRequest {
  if (!isRecord(body)) throw new RequestError('invalid_request', '请求体必须是 JSON 对象');
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new RequestError('invalid_request', 'messages 必须是非空数组');
  }

  const messages = body.messages.map(toMessage);
  const lastUserIndex = messages.findLastIndex((message) => message.role === 'user');
  if (lastUserIndex === -1) throw new RequestError('invalid_request', 'messages 里没有 user 消息');

  const lastUserContent = messages[lastUserIndex]?.content;
  const lastUserText = textOf(lastUserContent);
  const isKnowledgeNote = lastUserText.includes(KNOWLEDGE_NOTE_MARKER);
  const knowledgeNoteArguments = isKnowledgeNote
    ? parseKnowledgeNoteArguments(lastUserContent)
    : undefined;
  if (isKnowledgeNote && knowledgeNoteArguments === undefined) {
    throw new RequestError('invalid_request', '知识笔记计划格式不合法');
  }

  const isTaskTicket = lastUserText.includes(TASK_TICKET_MARKER);
  const taskTicketArguments = isTaskTicket ? parseTaskTicketArguments(lastUserContent) : undefined;
  if (isTaskTicket && taskTicketArguments === undefined) {
    throw new RequestError('invalid_request', '工单计划格式不合法');
  }
  const scenarioName = isKnowledgeNote
    ? KNOWLEDGE_NOTE_SCENARIO
    : isTaskTicket
      ? TASK_TICKET_SCENARIO
      : (SCENARIO_MARKER.exec(lastUserText)?.[1] ?? 'default');
  const scenario = scenarios.get(scenarioName);
  if (scenario === undefined) {
    throw new RequestError('unknown_scenario', `未知的场景：${scenarioName}`);
  }

  // 一次返回多个工具调用时只有一条 assistant 消息，所以按 assistant 消息数计步
  const afterUser = messages.slice(lastUserIndex + 1);
  const step = afterUser.filter((message) => message.role === 'assistant').length + 1;
  const lastAssistantIndex = afterUser.findLastIndex((message) => message.role === 'assistant');
  const toolResults = afterUser
    .slice(lastAssistantIndex + 1)
    .filter((message) => message.role === 'tool')
    .map(toToolResult);

  const streamOptions = isRecord(body.stream_options) ? body.stream_options : {};
  return {
    scenario,
    context: { step, toolResults, knowledgeNoteArguments, taskTicketArguments },
    model: typeof body.model === 'string' && body.model !== '' ? body.model : 'mock',
    stream: body.stream === true,
    includeUsage: streamOptions.include_usage === true,
    promptCharacters: messages.reduce((sum, message) => sum + textOf(message.content).length, 0),
    lastUserText,
  };
}

function toMessage(value: unknown): Message {
  if (!isRecord(value) || typeof value.role !== 'string') {
    throw new RequestError('invalid_request', 'messages 的每一项都要有 role');
  }
  return {
    role: value.role,
    content: value.content,
    toolCallId: typeof value.tool_call_id === 'string' ? value.tool_call_id : undefined,
  };
}

function toToolResult(message: Message): ToolResult {
  const content = textOf(message.content);
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    parsed = undefined;
  }
  const value = isRecord(parsed) ? parsed : undefined;
  return {
    toolCallId: message.toolCallId ?? '',
    content,
    isError: value === undefined || 'error' in value,
    value,
  };
}

/** content 可以是字符串，也可以是 `[{ type: 'text', text }]` 形式的分段。 */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : ''))
    .join('');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
