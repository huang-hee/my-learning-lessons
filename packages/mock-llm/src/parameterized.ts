/**
 * 可传参的场景：参数是一段 JSON，接在 `[[scenario:名称]]` 后面，直到消息末尾。
 * 固定场景只能给出写死的回复；要逐个检查一批表达式、一种少见的流格式或一段结构化输出时用这几个。
 */
import { isRecord } from './validate.ts';

export const CALL_TOOL_SCENARIO = 'call-tool';
export const LONG_TEXT_SCENARIO = 'long-text';
export const RAW_STREAM_SCENARIO = 'raw-stream';
export const TEXT_THEN_TOOLS_SCENARIO = 'text-then-tools';
export const STRUCTURED_OUTPUT_SCENARIO = 'structured-output';

export interface CallToolParameters {
  name?: string;
  /** 参数原文，不一定是合法 JSON。 */
  arguments: string;
  /** 模拟不守约定的模型：请求没有给工具也照样发起调用，用来检查调用方会不会拦住。 */
  ignoresMissingTools?: boolean;
}

export interface LongTextParameters {
  /** 分片数。 */
  chunks: number;
  /** 每片的字符数。 */
  size: number;
}

export interface TextThenToolsParameters {
  /** 依次输出的几段文字，每段的分片数和每片字符数各不相同。 */
  text: LongTextParameters[];
  calls: CallToolParameters[];
}

export interface RawStreamParameters {
  /** 每个 SSE 事件的 data 原文，依次发送；不自动补 `[DONE]`。 */
  frames: string[];
  contentType: string;
  /** 行结束符。 */
  eol: string;
  /** 每次写出的字节数；不传时一次写完。 */
  sliceBytes: number | undefined;
}

export interface StructuredOutputParameters {
  /** 模型输出的完整文字，通常是一段 JSON。 */
  text: string;
  /** schema：输出不符合请求里的 Schema；truncated：只输出前一半。 */
  flaw: 'schema' | 'truncated' | undefined;
  /** 模拟收下 strict: true 却不保证结果的兼容服务。 */
  ignoresStrict: boolean;
}

export interface ScenarioParameters {
  callTool?: CallToolParameters[];
  longText?: LongTextParameters;
  rawStream?: RawStreamParameters;
  textThenTools?: TextThenToolsParameters;
  structuredOutput?: StructuredOutputParameters;
}

/** 单次回复最多这么多字符，避免写错参数时占满内存。 */
const MAX_LONG_TEXT = 8 * 1024 * 1024;

/** 场景不需要参数时返回空对象；需要参数而参数不合法时返回 undefined。 */
export function parseScenarioParameters(
  scenarioName: string,
  text: string,
): ScenarioParameters | undefined {
  if (scenarioName === CALL_TOOL_SCENARIO) return parseCallTool(jsonOf(text));
  if (scenarioName === LONG_TEXT_SCENARIO) return parseLongText(jsonOf(text));
  if (scenarioName === RAW_STREAM_SCENARIO) return parseRawStream(jsonOf(text));
  if (scenarioName === TEXT_THEN_TOOLS_SCENARIO) return parseTextThenTools(jsonOf(text));
  if (scenarioName === STRUCTURED_OUTPUT_SCENARIO) return parseStructuredOutput(jsonOf(text));
  return {};
}

function parseCallTool(value: unknown): ScenarioParameters | undefined {
  const callTool = callsOf(value);
  return callTool === undefined ? undefined : { callTool };
}

function callsOf(value: unknown): CallToolParameters[] | undefined {
  const calls = Array.isArray(value) ? value : [value];
  if (calls.length === 0) return undefined;
  const parsed: CallToolParameters[] = [];
  for (const call of calls) {
    if (!isRecord(call) || call.arguments === undefined) return undefined;
    if (call.name !== undefined && typeof call.name !== 'string') return undefined;
    parsed.push({
      name: call.name,
      // 字符串当作参数原文，用来给出不合法的 JSON；其余写成 JSON
      arguments:
        typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments),
      ignoresMissingTools: call.ignoresMissingTools === true,
    });
  }
  return parsed;
}

function parseLongText(value: unknown): ScenarioParameters | undefined {
  const longText = longTextOf(value);
  return longText === undefined ? undefined : { longText };
}

function parseTextThenTools(value: unknown): ScenarioParameters | undefined {
  if (!isRecord(value) || !Array.isArray(value.text)) return undefined;
  const text = value.text.map(longTextOf).filter((part) => part !== undefined);
  const calls = callsOf(value.calls);
  if (calls === undefined || text.length === 0 || text.length !== value.text.length) {
    return undefined;
  }
  const total = text.reduce((sum, { chunks, size }) => sum + chunks * size, 0);
  return total > MAX_LONG_TEXT ? undefined : { textThenTools: { text, calls } };
}

function longTextOf(value: unknown): LongTextParameters | undefined {
  if (!isRecord(value)) return undefined;
  const { chunks, size } = value;
  if (!isPositiveInteger(chunks) || !isPositiveInteger(size) || chunks * size > MAX_LONG_TEXT) {
    return undefined;
  }
  return { chunks, size };
}

function parseRawStream(value: unknown): ScenarioParameters | undefined {
  if (!isRecord(value) || !Array.isArray(value.frames)) return undefined;
  const { contentType = 'text/event-stream', eol = '\n', sliceBytes } = value;
  if (typeof contentType !== 'string') return undefined;
  if (eol !== '\n' && eol !== '\r\n' && eol !== '\r') return undefined;
  if (sliceBytes !== undefined && !isPositiveInteger(sliceBytes)) return undefined;
  const frames = value.frames.map((frame) =>
    typeof frame === 'string' ? frame : JSON.stringify(frame),
  );
  return { rawStream: { frames, contentType, eol, sliceBytes } };
}

function parseStructuredOutput(value: unknown): ScenarioParameters | undefined {
  if (!isRecord(value) || value.value === undefined) return undefined;
  const { flaw, ignoresStrict = false } = value;
  if (flaw !== undefined && flaw !== 'schema' && flaw !== 'truncated') return undefined;
  if (typeof ignoresStrict !== 'boolean') return undefined;
  // 字符串当作输出原文，用来给出不是 JSON 的回复；其余写成 JSON
  const text = typeof value.value === 'string' ? value.value : JSON.stringify(value.value);
  return { structuredOutput: { text, flaw, ignoresStrict } };
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text.slice(text.indexOf(']]') + 2));
  } catch {
    return undefined;
  }
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}
