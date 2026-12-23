/**
 * 请求的合规检查：真实接口会拒绝的请求，这里也返回 400，不替调用方兜底。
 * 哪些规则查证过、哪些是按最保守的方式模拟的，见 README「拒绝哪些请求」。
 */

/** 工具名：字母、数字、下划线、连字符，最多 64 个字符。 */
const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;

export class RequestError extends Error {
  readonly code: string | null;
  /** 出错的请求字段，如 `messages.[2].role`；指不出具体字段时为 null。 */
  readonly param: string | null;

  constructor(code: string | null, message: string, param: string | null = null) {
    super(message);
    this.code = code;
    this.param = param;
  }
}

export interface Message {
  role: string;
  content: unknown;
  toolCallId: string | undefined;
  toolCalls: MessageToolCall[];
}

export interface MessageToolCall {
  id: string;
  name: string;
}

/** 取出请求里定义的工具名；没传 tools 或传了空数组时返回空集合。 */
export function toolNamesOf(tools: unknown): ReadonlySet<string> {
  if (tools === undefined || tools === null) return new Set();
  if (!Array.isArray(tools)) throw invalid('tools 必须是数组', 'tools');
  return new Set(
    tools.map((tool: unknown, index) => {
      const at = `tools[${index}]`;
      if (!isRecord(tool) || tool.type !== 'function' || !isRecord(tool.function)) {
        throw invalid(`${at} 必须是 { "type": "function", "function": { … } }`, at);
      }
      const { name } = tool.function;
      if (!isToolName(name)) throw invalidName(name, `${at}.function.name`);
      return name;
    }),
  );
}

export function toMessage(value: unknown, index: number): Message {
  if (!isRecord(value) || typeof value.role !== 'string') {
    throw new RequestError('invalid_request', 'messages 的每一项都要有 role');
  }
  const hasToolCalls = value.tool_calls !== undefined && value.tool_calls !== null;
  if (value.role === 'assistant' && !hasToolCalls && !hasText(value.content, value.refusal)) {
    throw invalid(
      `第 ${index + 1} 条消息（assistant）既没有 content，也没有 tool_calls`,
      `messages.[${index}].content`,
    );
  }
  return {
    role: value.role,
    content: value.content,
    toolCallId: typeof value.tool_call_id === 'string' ? value.tool_call_id : undefined,
    toolCalls:
      value.role === 'assistant' && hasToolCalls ? toolCallsOf(value.tool_calls, index) : [],
  };
}

function toolCallsOf(value: unknown, messageIndex: number): MessageToolCall[] {
  const at = `messages[${messageIndex}].tool_calls`;
  if (!Array.isArray(value)) throw invalid(`${at} 必须是数组`, at);
  if (value.length === 0) {
    throw new RequestError('empty_array', `${at} 是空数组，没有工具调用时不要带这个字段`, at);
  }
  const calls = value.map((call: unknown, index) => {
    if (
      !isRecord(call) ||
      typeof call.id !== 'string' ||
      call.id === '' ||
      call.type !== 'function' ||
      !isRecord(call.function) ||
      typeof call.function.arguments !== 'string'
    ) {
      throw invalid(
        `${at}[${index}] 必须带 id、"type": "function" 和 function.arguments（字符串）`,
        `${at}[${index}]`,
      );
    }
    // 名字的检查放到 checkToolNames：要先知道这一步是哪个场景发出的
    const { name } = call.function;
    return { id: call.id, name: typeof name === 'string' ? name : '' };
  });
  const repeated = calls.find((call, index) => calls.findIndex(({ id }) => id === call.id) < index);
  if (repeated) throw invalid(`${at} 里的编号 ${repeated.id} 重复`, at);
  return calls;
}

/**
 * 发起了工具调用的 assistant 消息后面，必须紧跟每个调用各一条 tool 消息，先后不限；
 * 中间不能夹别的消息，也不能多出没有对应调用的结果。
 */
export function checkToolResults(messages: readonly Message[]): void {
  let caller = -1;
  let waiting: string[] = [];
  let answered: string[] = [];

  const requireAnswered = (next: string) => {
    if (waiting.length === 0) return;
    throw invalid(
      `第 ${caller + 1} 条消息（assistant）发起的工具调用缺少结果：${waiting.join('、')}。` +
        `它们的 tool 消息必须紧跟在这条消息后面，${next}`,
      `messages.[${caller}].role`,
    );
  };

  messages.forEach((message, index) => {
    if (message.role !== 'tool') {
      requireAnswered(`现在紧接着的是第 ${index + 1} 条消息（${message.role}）`);
      caller = index;
      waiting = message.toolCalls.map(({ id }) => id);
      answered = [];
      return;
    }

    const label = `第 ${index + 1} 条消息（tool）`;
    const { toolCallId: id } = message;
    if (id === undefined || id === '') {
      throw invalid(`${label}没有 tool_call_id`, `messages.[${index}].tool_call_id`);
    }
    if (waiting.includes(id)) {
      waiting = waiting.filter((item) => item !== id);
      answered.push(id);
      return;
    }
    const param = `messages.[${index}].role`;
    if (answered.includes(id)) throw invalid(`${label}重复回答了工具调用 ${id}`, param);
    if (waiting.length + answered.length === 0) {
      throw invalid(`${label}回答的是 ${id}，但它前面没有发起工具调用的 assistant 消息`, param);
    }
    throw invalid(
      `${label}回答的是 ${id}，第 ${caller + 1} 条消息（assistant）没有发起过这个编号的工具调用`,
      param,
    );
  });
  requireAnswered('现在已经没有后续消息');
}

/**
 * 历史里每个工具调用的名字都要合规，并且在这次请求的 tools 里有定义。
 * 模型自己编出来的名字（issuedNames）例外：调用方原样带回它，再附上「没有这个工具」的结果，是正常的处理方式。
 */
export function checkToolNames(
  messages: readonly Message[],
  defined: ReadonlySet<string>,
  issuedBy: (index: number) => { names: readonly string[]; nameless: boolean },
): void {
  messages.forEach((message, index) => {
    if (message.toolCalls.every(({ name }) => defined.has(name))) return;
    const { names, nameless } = issuedBy(index);
    message.toolCalls.forEach(({ id, name }, callIndex) => {
      if (defined.has(name) || (name === '' && nameless)) return;
      const param = `messages[${index}].tool_calls[${callIndex}].function.name`;
      if (!isToolName(name)) throw invalidName(name, param);
      if (names.includes(name)) return;
      throw invalid(
        `第 ${index + 1} 条消息（assistant）的工具调用 ${id} 用了工具 ${name}，` +
          '这次请求的 tools 里没有定义它',
        param,
      );
    });
  });
}

/** 输出长度上限：max_completion_tokens，或者已弃用的 max_tokens；都没传时为 undefined。 */
export function outputLimitOf(body: Record<string, unknown>): number | undefined {
  const given = (['max_completion_tokens', 'max_tokens'] as const).filter(
    (key) => body[key] !== undefined && body[key] !== null,
  );
  for (const key of given) {
    if (!Number.isSafeInteger(body[key]) || (body[key] as number) < 1) {
      throw invalid(`${key} 必须是大于 0 的整数`, key);
    }
  }
  if (given.length > 1) {
    throw invalid('max_tokens 和 max_completion_tokens 只能传一个', 'max_tokens');
  }
  return given[0] === undefined ? undefined : (body[given[0]] as number);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isToolName(value: unknown): value is string {
  return typeof value === 'string' && TOOL_NAME.test(value);
}

function hasText(content: unknown, refusal: unknown): boolean {
  return (
    typeof content === 'string' ||
    (Array.isArray(content) && content.length > 0) ||
    typeof refusal === 'string'
  );
}

function invalid(message: string, param: string): RequestError {
  return new RequestError(null, message, param);
}

function invalidName(name: unknown, param: string): RequestError {
  return invalid(
    `${param} 不合规：${JSON.stringify(name) ?? '没有传'}。` +
      '工具名只能用字母、数字、下划线和连字符，长度 1～64',
    param,
  );
}
