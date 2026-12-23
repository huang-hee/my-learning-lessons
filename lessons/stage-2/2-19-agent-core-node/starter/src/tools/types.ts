import type { Database } from '../db/database.ts';

export interface ToolContext {
  owner: string;
  runId: string;
  /** 任务被取消或工具超时时触发，耗时的工具要响应它并尽快停下。 */
  signal: AbortSignal;
}

export interface ToolOutput {
  /** 工具结果，写进 tool.completed 事件并交给模型。 */
  result: Record<string, unknown>;
  /**
   * 工具要写入数据库的内容。工具自己不写库，交给执行器和 tool.completed 放在同一个事务里：
   * 分开写的话，两次写入之间任务被取消，会留下「笔记已保存、任务里却没有记录」。
   */
  persist?: (db: Database) => void;
}

export interface Tool {
  name: string;
  description: string;
  /** JSON Schema，原样放进模型请求的 tools[].function.parameters。 */
  parameters: Record<string, unknown>;
  needsApproval: boolean;
  /** 返回不合法的字段名；为空表示参数合法。 */
  validate(args: Record<string, unknown>): string[];
  /**
   * 执行工具。可以直接返回结果，也可以返回 Promise；执行器统一 await，
   * 同步抛出的错误和 Promise 拒绝都在同一个 try 里处理。
   */
  execute(args: Record<string, unknown>, context: ToolContext): ToolOutput | Promise<ToolOutput>;
}

/** 工具自身执行出错（如除以零），任务继续，错误作为工具结果交给模型。 */
export class ToolError extends Error {}

/** 检查参数只包含允许的字段；多出来的字段也算不合法，和规格里的 additionalProperties: false 一致。 */
export function unknownFields(args: Record<string, unknown>, allowed: readonly string[]): string[] {
  return Object.keys(args).filter((key) => !allowed.includes(key));
}
