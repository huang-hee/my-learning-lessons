import {
  KNOWLEDGE_NOTE_MARKER,
  KNOWLEDGE_NOTE_SCENARIO,
  parseKnowledgeNoteArguments,
} from './knowledge-note.ts';
import { parseScenarioParameters } from './parameterized.ts';
import { scenarios, type Scenario, type ScenarioContext, type ToolResult } from './scenarios.ts';
import { checkStructuredOutput } from './structured-output.ts';
import {
  TASK_TICKET_MARKER,
  TASK_TICKET_SCENARIO,
  parseTaskTicketArguments,
} from './task-ticket.ts';
import {
  checkToolNames,
  checkToolResults,
  isRecord,
  outputLimitOf,
  RequestError,
  toMessage,
  toolNamesOf,
  type Message,
} from './validate.ts';

const SCENARIO_MARKER = /\[\[scenario:([a-z0-9-]+)\]\]/;

export interface ParsedRequest {
  scenario: Scenario;
  context: ScenarioContext;
  model: string;
  stream: boolean;
  includeUsage: boolean;
  /** 这次能不能返回工具调用：请求里定义了工具，并且没有用 tool_choice: "none" 关掉。 */
  canCallTools: boolean;
  /** 输出长度上限；没传时为 undefined。 */
  outputLimit: number | undefined;
  /** 所有消息文字的字符数，用来生成可重复的用量数字。 */
  promptCharacters: number;
  /** 最后一条 user 消息的文字，测试用它找到自己发起的请求。 */
  lastUserText: string;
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
  const defined = toolNamesOf(body.tools);
  const outputLimit = outputLimitOf(body);
  checkToolResults(messages);
  checkToolNames(messages, defined, (index) => issuedTools(messages.slice(0, index)));

  const { scenario, context, lastUserText } = planStep(messages);
  const structuredOutput = context.parameters?.structuredOutput;
  if (structuredOutput !== undefined) checkStructuredOutput(structuredOutput, body.response_format);

  const streamOptions = isRecord(body.stream_options) ? body.stream_options : {};
  return {
    scenario,
    context,
    model: typeof body.model === 'string' && body.model !== '' ? body.model : 'mock',
    stream: body.stream === true,
    includeUsage: streamOptions.include_usage === true,
    canCallTools: defined.size > 0 && body.tool_choice !== 'none',
    outputLimit,
    promptCharacters: messages.reduce((sum, message) => sum + textOf(message.content).length, 0),
    lastUserText,
  };
}

/** 模型在这些消息之后发出的工具调用；历史里的场景认不出来时当作没有。 */
function issuedTools(messages: readonly Message[]): { names: string[]; nameless: boolean } {
  try {
    const { scenario, context } = planStep(messages);
    const reply = scenario.reply(context);
    const calls = reply.type === 'tool_calls' ? reply.calls : [];
    return {
      names: calls.flatMap(({ name }) => name ?? []),
      nameless: scenario.acceptsMissingToolName === true,
    };
  } catch (error) {
    if (error instanceof RequestError) return { names: [], nameless: false };
    throw error;
  }
}

/** 由已有的消息定出接下来这一步用哪个场景、走到第几步。 */
function planStep(messages: readonly Message[]): {
  scenario: Scenario;
  context: ScenarioContext;
  lastUserText: string;
} {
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

  const parameters = parseScenarioParameters(scenarioName, lastUserText);
  if (parameters === undefined) {
    throw new RequestError('invalid_request', `场景 ${scenarioName} 的参数不合法`);
  }

  // 一次返回多个工具调用时只有一条 assistant 消息，所以按 assistant 消息数计步
  const afterUser = messages.slice(lastUserIndex + 1);
  const step = afterUser.filter((message) => message.role === 'assistant').length + 1;
  const lastAssistantIndex = afterUser.findLastIndex((message) => message.role === 'assistant');
  const toolResults = afterUser
    .slice(lastAssistantIndex + 1)
    .filter((message) => message.role === 'tool')
    .map(toToolResult);

  return {
    scenario,
    context: { step, toolResults, knowledgeNoteArguments, taskTicketArguments, parameters },
    lastUserText,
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
