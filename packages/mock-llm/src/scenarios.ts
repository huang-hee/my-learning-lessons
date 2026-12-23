/**
 * 场景脚本：根据「当前是第几步」和「上一步的工具结果」决定这一步怎么回复。
 * 回复内容、切片大小、间隔都是固定的，同样的请求总是得到同样的结果。
 */
import { KNOWLEDGE_NOTE_SCENARIO } from './knowledge-note.ts';
import {
  CALL_TOOL_SCENARIO,
  LONG_TEXT_SCENARIO,
  RAW_STREAM_SCENARIO,
  STRUCTURED_OUTPUT_SCENARIO,
  TEXT_THEN_TOOLS_SCENARIO,
  type RawStreamParameters,
  type ScenarioParameters,
} from './parameterized.ts';
import { TASK_TICKET_SCENARIO } from './task-ticket.ts';

export interface ToolResult {
  toolCallId: string;
  /** 工具结果原文，约定为 JSON：成功时是结果对象，失败时是 `{ "error": { … } }`。 */
  content: string;
  isError: boolean;
  /** 成功时解析出的结果对象；不是合法 JSON 时为 undefined。 */
  value: Record<string, unknown> | undefined;
}

export interface ScenarioContext {
  /** 从 1 开始：最后一条 user 消息之后已有 n 条 assistant 消息，就是第 n + 1 步。 */
  step: number;
  /** 最后一条 assistant 消息之后的工具结果，按出现顺序。 */
  toolResults: readonly ToolResult[];
  /** BFF 内部场景携带的知识笔记工具参数。 */
  knowledgeNoteArguments?: string;
  /** BFF 内部的工单计划参数。 */
  taskTicketArguments?: string;
  /** 可传参的场景的参数。 */
  parameters?: ScenarioParameters;
}

export interface PlannedToolCall {
  name?: string;
  /** 参数原文，不一定是合法 JSON（bad-arguments 场景故意不完整）。 */
  arguments: string;
  /** 请求没有给工具时也照样返回这个调用；默认改成文字回复。 */
  ignoresMissingTools?: boolean;
}

export type Reply =
  | {
      type: 'text';
      text: string;
      chunkSize: number;
      intervalMs: number;
      /** 模型拒绝回答：这段文字放在 refusal 里，不放在 content 里。 */
      refusal?: boolean;
      /** 没说完就停下时为 length，默认 stop。 */
      finishReason?: 'length';
    }
  | {
      type: 'tool_calls';
      calls: readonly PlannedToolCall[];
      intervalMs: number;
      /** 工具调用之前输出的文字，每项一片。 */
      textPieces?: readonly string[];
      /** 没说完就停下时为 length，默认 tool_calls。 */
      finishReason?: 'length';
    }
  | {
      type: 'stream_cut';
      text: string;
      chunkSize: number;
      intervalMs: number;
      chunksBeforeCut: number;
    }
  | { type: 'hang' }
  | ({ type: 'raw_stream' } & RawStreamParameters)
  | {
      type: 'error';
      status: number;
      errorType: string;
      code: string | null;
      message: string;
      retryAfterSeconds?: number;
    };

export interface Scenario {
  name: string;
  description: string;
  /**
   * 模拟真实服务的差异：每片带 obfuscation；不论是否要求都在 [DONE] 前发 choices 为空的用量分片
   * （要求了用量时其余分片的 usage 为 null）；工具参数切成多片且只有第一片带 id 和 name。
   */
  vendorQuirks?: boolean;
  /**
   * 模型在这个场景里就没给出工具名，调用方只能带着空名字回传，这里收下，好让场景走到第 2 步。
   * OpenAI 的接口不接受空的工具名。
   */
  acceptsMissingToolName?: boolean;
  reply(context: ScenarioContext): Reply;
}

export const DEFAULT_REPLY = '你好，我是模拟模型。';
/** call-tool、raw-stream、text-then-tools 场景第 2 步的回复。 */
export const DONE_REPLY = '完成';

/** 没有可用的工具时，用这句话代替场景里的工具调用。 */
export const NO_TOOLS_REPLY = '这次请求没有可用的工具，我只能直接回复。';
export const REFUSAL_REPLY = '抱歉，我不能协助处理这个请求。';

export const LONG_TEXT =
  '流式输出把一次完整的回复拆成许多小片段，按生成顺序依次发送给客户端。' +
  '客户端每收到一片就追加到界面上，用户不必等整段内容生成完毕就能开始阅读。' +
  '这种方式缩短了首字等待时间，也带来了新的问题：连接可能中途断开，片段可能切在任意位置，' +
  '界面要处理停止、重试和错误提示。客户端还应当按收到的顺序拼接片段，并在流结束时核对完整内容。' +
  '本段文字用于演示普通的流式回复，每次发送四个字符。';

const TEXT_INTERVAL_MS = 20;
const SLOW_INTERVAL_MS = 300;
const TOOL_INTERVAL_MS = 20;

const text = (value: string, chunkSize = 4, intervalMs = TEXT_INTERVAL_MS): Reply => ({
  type: 'text',
  text: value,
  chunkSize,
  intervalMs,
});

/** 模拟模型给出的工具调用 id：第几步的第几个调用。回传的工具结果按它对应回调用。 */
export function mockToolCallId(step: number, index: number): string {
  return `call_mock_${step}_${index}`;
}

/** 按 tool_call_id 找某一步某个调用的结果：调用方回传结果的顺序不一定和调用顺序相同。 */
function resultOf(
  toolResults: readonly ToolResult[],
  step: number,
  index: number,
): ToolResult | undefined {
  return toolResults.find((result) => result.toolCallId === mockToolCallId(step, index));
}

const toolCalls = (...calls: PlannedToolCall[]): Reply => ({
  type: 'tool_calls',
  calls,
  intervalMs: TOOL_INTERVAL_MS,
});

const calculator = (expression: string): PlannedToolCall => ({
  name: 'calculator',
  arguments: JSON.stringify({ expression }),
});

const SAVE_NOTE: PlannedToolCall = {
  name: 'save_note',
  arguments: JSON.stringify({ title: '购物清单', content: '牛奶、鸡蛋、面包' }),
};

const TRAVEL_NOTE_TITLE = '上海差旅费用核对';
const TRAVEL_NOTE_CONTENT =
  '上海住宿 680 元/晚，上限 650 元/晚，超出 30 元，需补充超标说明。\n' +
  '依据：《差旅管理办法》第 4.2 条（示例资料）。';

function describeResult(result: ToolResult | undefined): string {
  if (result === undefined) return '没有收到工具结果';
  if (result.isError) return '工具执行失败';
  const value = result.value?.value;
  return typeof value === 'number' ? `结果是 ${value}` : '工具已执行';
}

const WEATHER: PlannedToolCall = {
  name: 'get_weather',
  arguments: JSON.stringify({ city: '上海' }),
};
const BILL: PlannedToolCall = {
  name: 'calculate_bill',
  arguments: JSON.stringify({ unit_price: '0.10', quantity: 3 }),
};

function weatherOf(result: ToolResult | undefined) {
  if (!result || result.isError || !result.value) return;
  const { city, condition, temperature_c: temperature } = result.value;
  if (
    city === '上海' &&
    typeof condition === 'string' &&
    condition.trim() &&
    typeof temperature === 'number' &&
    Number.isFinite(temperature)
  ) {
    return { city, condition, temperature };
  }
}

function billOf(result: ToolResult | undefined) {
  if (!result || result.isError || !result.value) return;
  const { total, currency } = result.value;
  if (currency === 'CNY' && typeof total === 'string' && /^\d+\.\d{2}$/.test(total)) return total;
}

const scenarioList: Scenario[] = [
  {
    name: 'default',
    description: `没有场景标记时的默认回复「${DEFAULT_REPLY}」，每 2 字一片`,
    reply: () => text(DEFAULT_REPLY, 2),
  },
  {
    name: 'text',
    description: '约 200 字的固定段落，每 4 字一片，间隔 20 ms',
    reply: () => text(LONG_TEXT),
  },
  {
    name: 'slow',
    description: '同 text，间隔 300 ms，用于测试取消与心跳',
    reply: () => text(LONG_TEXT, 4, SLOW_INTERVAL_MS),
  },
  {
    name: 'tool-auto',
    description: '第 1 步调用 calculator（1+2）；第 2 步根据工具结果回复',
    reply: ({ step, toolResults }) =>
      step === 1
        ? toolCalls(calculator('1+2'))
        : text(`1+2 的计算${describeResult(toolResults[0])}。`),
  },
  {
    name: 'weather-and-bill',
    description: '一次请求查上海天气和算账，下一步按调用 id 配对两份结果',
    reply: ({ step, toolResults }) => {
      if (step === 1) return toolCalls(WEATHER, BILL);
      const weather = weatherOf(resultOf(toolResults, 1, 0));
      const total = billOf(resultOf(toolResults, 1, 1));
      if (!weather) return text('没能取得上海天气。');
      if (!total) return text('没能取得账单金额。');
      return text(
        `${weather.city}${weather.condition}，${weather.temperature}°C。合计 ${total} CNY。`,
      );
    },
  },
  {
    name: 'weather-budget',
    description: '先查上海天气，只有多云时才继续算账，最后按账单结果回复',
    reply: ({ step, toolResults }) => {
      if (step === 1) return toolCalls(WEATHER);
      if (step === 2) {
        const weather = weatherOf(resultOf(toolResults, 1, 0));
        if (!weather) return text('没能取得上海天气。');
        return weather.condition === '多云'
          ? toolCalls(BILL)
          : text(`上海${weather.condition}，不需要算账。`);
      }
      const total = billOf(resultOf(toolResults, 2, 0));
      return text(total ? `上海多云，三件商品合计 ${total} 元。` : '没能取得账单金额。');
    },
  },
  {
    name: 'tool-approval',
    description: '第 1 步调用需要确认的 save_note；第 2 步回复「已保存」或「已取消保存」',
    reply: ({ step, toolResults }) => {
      if (step === 1) return toolCalls(SAVE_NOTE);
      return text(toolResults[0]?.isError === false ? '已保存' : '已取消保存');
    },
  },
  {
    name: TASK_TICKET_SCENARIO,
    description: '按原计划申请工单，并根据人工决策回复授权状态',
    reply: ({ step, toolResults, taskTicketArguments }) => {
      if (step === 1 && taskTicketArguments !== undefined) {
        return toolCalls({ name: 'request_ticket', arguments: taskTicketArguments });
      }
      const [result] = toolResults;
      return text(
        result?.value?.approved === true && !result.isError
          ? '工单申请已获准提交，处理状态请查看任务中心。'
          : '工单申请未获批准。',
      );
    },
  },
  {
    name: 'travel-note',
    description: '请求保存上海差旅核对笔记，收到工具结果后回复保存状态',
    reply: ({ step, toolResults }) => {
      if (step === 1) {
        return toolCalls({
          name: 'save_note',
          arguments: JSON.stringify({ title: TRAVEL_NOTE_TITLE, content: TRAVEL_NOTE_CONTENT }),
        });
      }

      const result = resultOf(toolResults, 1, 0);
      const noteId = result?.value?.note_id;
      if (result?.isError === false && typeof noteId === 'string' && noteId.trim()) {
        return text(`已保存笔记「${TRAVEL_NOTE_TITLE}」。\n\n${TRAVEL_NOTE_CONTENT}`);
      }

      const error = result?.value?.error;
      if (typeof error === 'object' && error !== null && 'code' in error) {
        if (error.code === 'tool_rejected')
          return text(`审批已拒绝，未保存「${TRAVEL_NOTE_TITLE}」。`);
      }
      return text(`未能确认「${TRAVEL_NOTE_TITLE}」已保存。`);
    },
  },
  {
    name: KNOWLEDGE_NOTE_SCENARIO,
    description: '内部场景，使用 BFF 传入的计划申请保存知识笔记',
    reply: ({ step, toolResults, knowledgeNoteArguments }) => {
      if (step === 1 && knowledgeNoteArguments !== undefined) {
        return toolCalls({ name: 'save_note', arguments: knowledgeNoteArguments });
      }

      const result = step === 2 ? resultOf(toolResults, 1, 0) : undefined;
      const noteId = result?.value?.note_id;
      if (result?.isError === false && typeof noteId === 'string' && noteId.trim()) {
        return text('知识笔记已保存。');
      }

      const error = result?.value?.error;
      if (typeof error === 'object' && error !== null && 'code' in error) {
        if (error.code === 'tool_rejected') return text('审批已拒绝，未保存知识笔记。');
      }
      return text('未能确认知识笔记已保存。');
    },
  },
  {
    name: 'multi-tool',
    description: '第 1、2 步各调用一次 calculator，第 3 步回复',
    reply: ({ step, toolResults }) => {
      if (step === 1) return toolCalls(calculator('1+2'));
      if (step === 2) return toolCalls(calculator('3*4'));
      return text(`第二次计算${describeResult(toolResults[0])}。`);
    },
  },
  {
    name: 'tool-loop',
    description: '每一步都调用 calculator，用于验证步数上限',
    reply: () => toolCalls(calculator('1+1')),
  },
  {
    name: 'slow-tool',
    description: '第 1 步调用 slow_task（5 秒），用于测试取消与工具超时',
    reply: ({ step }) =>
      step === 1
        ? toolCalls({ name: 'slow_task', arguments: JSON.stringify({ seconds: 5 }) })
        : text('耗时任务已完成。'),
  },
  {
    name: 'stream-cut',
    description: '发出 3 个文字分片后直接断开连接，不发 [DONE]',
    reply: () => ({
      type: 'stream_cut',
      text: LONG_TEXT,
      chunkSize: 4,
      intervalMs: TEXT_INTERVAL_MS,
      chunksBeforeCut: 3,
    }),
  },
  {
    name: 'hang',
    description: '返回响应头后不再发送数据，用于验证模型请求超时',
    reply: () => ({ type: 'hang' }),
  },
  {
    name: 'rate-limit',
    description: '返回 429，Retry-After: 1',
    reply: () => ({
      type: 'error',
      status: 429,
      errorType: 'rate_limit_error',
      code: 'rate_limit_exceeded',
      message: '请求过于频繁，请稍后重试。',
      retryAfterSeconds: 1,
    }),
  },
  {
    name: 'server-error',
    description: '返回 500',
    reply: () => ({
      type: 'error',
      status: 500,
      errorType: 'server_error',
      code: null,
      message: '模拟的服务端错误。',
    }),
  },
  {
    name: 'bad-arguments',
    description: '调用 calculator，参数是不完整的 JSON；第 2 步回复',
    reply: ({ step }) =>
      step === 1
        ? toolCalls({ name: 'calculator', arguments: '{"expression": "1+' })
        : text('参数格式有误，没能完成计算。'),
  },
  {
    name: 'wrong-arguments',
    description: '调用 calculator，参数是合法 JSON 但字段不对；第 2 步回复',
    reply: ({ step }) =>
      step === 1
        ? toolCalls({ name: 'calculator', arguments: JSON.stringify({ expr: '1+2' }) })
        : text('参数字段有误，没能完成计算。'),
  },
  {
    name: 'unknown-tool',
    description: '调用不存在的工具 get_weather；第 2 步回复',
    reply: ({ step }) =>
      step === 1
        ? toolCalls({ name: 'get_weather', arguments: JSON.stringify({ city: '上海' }) })
        : text('没有可用的天气工具。'),
  },
  {
    name: 'missing-tool-name',
    description: '第 1 步返回缺少 function.name 的工具调用；第 2 步根据工具结果回复',
    acceptsMissingToolName: true,
    reply: ({ step, toolResults }) =>
      step === 1 ? toolCalls({ arguments: '{}' }) : text(`${describeResult(toolResults[0])}。`),
  },
  {
    name: 'tool-error',
    description: '调用 calculator 计算 1/0，工具执行失败；第 2 步回复',
    reply: ({ step, toolResults }) =>
      step === 1 ? toolCalls(calculator('1/0')) : text(`计算${describeResult(toolResults[0])}。`),
  },
  {
    name: 'parallel-tools',
    description:
      '第 1 步在同一次响应里返回 calculator（index 0）和 save_note（index 1）；第 2 步回复',
    reply: ({ step, toolResults }) => {
      if (step === 1) return toolCalls(calculator('1+2'), SAVE_NOTE);
      const note = resultOf(toolResults, 1, 1)?.isError === false ? '笔记已保存' : '笔记没有保存';
      return text(`计算${describeResult(resultOf(toolResults, 1, 0))}，${note}。`);
    },
  },
  {
    name: 'vendor-quirks',
    description:
      '每片带 obfuscation；不论是否要求都在 [DONE] 前发 choices 为空的用量分片；calculator 参数切成多片，id 和 name 只在第一片；第 2 步回复',
    vendorQuirks: true,
    reply: ({ step, toolResults }) =>
      step === 1
        ? toolCalls(calculator('(1+2)*3'))
        : text(`(1+2)*3 的计算${describeResult(toolResults[0])}。`),
  },
  {
    name: CALL_TOOL_SCENARIO,
    description:
      '第 1 步按消息里的 JSON 调用工具，如 {"name":"calculator","arguments":{"expression":"1 + 2"}}；传数组时一次调用多个，arguments 是字符串时原样发出；第 2 步回复「完成」',
    reply: ({ step, parameters }) =>
      step === 1 && parameters?.callTool !== undefined
        ? toolCalls(...parameters.callTool)
        : text(DONE_REPLY),
  },
  {
    name: LONG_TEXT_SCENARIO,
    description:
      '按消息里的 JSON（{"chunks":分片数,"size":每片字符数}）不停顿地输出，用于大量分片和超大分片',
    reply: ({ parameters }) => {
      const { chunks, size } = parameters?.longText ?? { chunks: 1, size: 1 };
      return text('x'.repeat(chunks * size), size, 0);
    },
  },
  {
    name: RAW_STREAM_SCENARIO,
    description:
      '第 1 步原样发送消息里的 JSON 给出的分片（{"frames":[…],"contentType"?,"eol"?,"sliceBytes"?}），不补 [DONE]，用于少见的流格式；第 2 步回复「完成」',
    reply: ({ step, parameters }) =>
      step === 1 && parameters?.rawStream !== undefined
        ? { type: 'raw_stream', ...parameters.rawStream }
        : text(DONE_REPLY),
  },
  {
    name: TEXT_THEN_TOOLS_SCENARIO,
    description:
      '第 1 步不停顿地输出几段文字，再调用工具（{"text":[{"chunks","size"}…],"calls":[{"name","arguments"}…]}），用于先攒下很多事件、再停在等待确认；第 2 步回复「完成」',
    reply: ({ step, parameters }) => {
      if (step !== 1 || parameters?.textThenTools === undefined) return text(DONE_REPLY);
      const { text: parts, calls } = parameters.textThenTools;
      const textPieces = parts.flatMap(({ chunks, size }) =>
        Array.from({ length: chunks }, () => 'x'.repeat(size)),
      );
      return { type: 'tool_calls', calls, intervalMs: 0, textPieces };
    },
  },
  {
    name: 'refusal',
    description: '模型拒绝回答：拒绝的说明在 refusal 里，content 为 null，结束原因仍是 stop',
    reply: () => ({
      type: 'text',
      text: REFUSAL_REPLY,
      chunkSize: 4,
      intervalMs: TEXT_INTERVAL_MS,
      refusal: true,
    }),
  },
  {
    name: STRUCTURED_OUTPUT_SCENARIO,
    description:
      '输出消息里给出的 JSON（{"value":…,"flaw"?:"schema"|"truncated","ignoresStrict"?}），flaw 用来给出不符合 Schema 或没输出完的 JSON',
    reply: ({ parameters }) => {
      const { text: output, flaw } = parameters?.structuredOutput ?? { text: '{}' };
      if (flaw !== 'truncated') return text(output);
      const characters = Array.from(output);
      return {
        type: 'text',
        text: characters.slice(0, Math.ceil(characters.length / 2)).join(''),
        chunkSize: 4,
        intervalMs: TEXT_INTERVAL_MS,
        finishReason: 'length',
      };
    },
  },
];

export const scenarios: ReadonlyMap<string, Scenario> = new Map(
  scenarioList.map((scenario) => [scenario.name, scenario]),
);

export const scenarioNames: readonly string[] = scenarioList.map((scenario) => scenario.name);
