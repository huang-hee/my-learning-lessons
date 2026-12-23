import { allowsTool } from '../agent-snapshot.ts';
import { now } from '../clock.ts';
import type { Config } from '../config.ts';
import type { Database } from '../db/database.ts';
import type { RunEvents } from '../events/run-events.ts';
import { newId } from '../ids.ts';
import type { ModelReply, ModelToolCall } from '../llm/accumulator.ts';
import {
  ModelError,
  streamChat,
  type ChatMessage,
  type ToolDefinition,
} from '../llm/chat-client.ts';
import { insertMessage, listMessages } from '../store/messages.ts';
import { getRun, incrementSteps, isTerminal, type Run, type RunError } from '../store/runs.ts';
import { findToolCallByName } from '../store/tool-calls.ts';
import { toolDefinitions } from '../tools/registry.ts';
import { matchesTicketPlan, requestTicket, taskTicketPlanOf } from '../tools/request-ticket.ts';
import type { ActiveRuns } from './active-runs.ts';
import { processToolCall, resumeToolCall } from './tool-call.ts';

/** 一次模型请求算一步，单个任务最多 8 步，防止模型反复调用工具停不下来。 */
export const MAX_STEPS = 8;

export interface ExecutorDeps {
  config: Config;
  db: Database;
  events: RunEvents;
  activeRuns: ActiveRuns;
}

export class Executor {
  private readonly deps: ExecutorDeps;

  constructor(deps: ExecutorDeps) {
    this.deps = deps;
  }

  // region 启动任务
  /**
   * 在后台执行任务，不等待它结束：发起任务的请求立即返回，进展通过事件流推送。
   * 用 setImmediate 推迟到当前这轮事件处理之后，发起任务的响应先发出去。
   * 这个实现里任务处于 queued 的时间极短，取消请求几乎赶不上；
   * 但执行改成排队（如固定大小的线程池）时，取消就可能发生在排队期间，
   * 下面 markStarted 返回 false 处理的就是这种情况。
   */
  start(runId: string): void {
    setImmediate(() => this.launch(runId, false));
  }

  /** 启动期间同步登记审批等待，随后才能接收审批请求。 */
  recoverTaskTicket(runId: string): void {
    this.launch(runId, true);
  }

  private launch(runId: string, recovering: boolean): void {
    this.execute(runId, recovering).catch((error: unknown) => {
      console.error(`任务 ${runId} 执行出错：`, error);
    });
  }

  private async execute(runId: string, recovering: boolean): Promise<void> {
    const { db, events, activeRuns } = this.deps;
    const signal = activeRuns.start(runId);
    try {
      let run = recovering ? getRun(db, runId) : undefined;
      if (run === undefined || run.status === 'queued') {
        // 排队期间已被取消时，任务不再执行
        if (!events.markStarted(runId)) return;
        run = getRun(db, runId);
      } else if (isTerminal(run.status)) {
        return;
      }

      const ticketPlan = run.agentSnapshot === null ? taskTicketPlanOf(run.input) : undefined;
      if (ticketPlan === undefined) {
        await this.runSteps(run, this.conversationOf(run), signal);
      } else {
        await this.runTaskTicket(run, ticketPlan, signal);
      }
    } catch (error) {
      // 被取消时取消接口已经写好了终态，这里安静地停下
      if (signal.aborted) return;
      events.finish(runId, { status: 'failed', error: toRunError(error) });
    } finally {
      activeRuns.finish(runId);
    }
  }
  // endregion 启动任务

  // region 执行循环
  /** 请求模型 → 执行工具 → 再请求模型，直到模型给出不含工具调用的回复。 */
  private async runSteps(run: Run, messages: ChatMessage[], signal: AbortSignal): Promise<void> {
    const { db, events } = this.deps;
    const tools = toolDefinitions().filter(({ function: tool }) =>
      allowsTool(run.agentSnapshot, tool.name),
    );
    for (;;) {
      if (getRun(db, run.id).steps >= MAX_STEPS) {
        events.finish(run.id, {
          status: 'failed',
          error: { code: 'max_steps_exceeded', message: `超过 ${MAX_STEPS} 步仍未得到最终回复` },
        });
        return;
      }
      incrementSteps(db, run.id, now());

      const reply = await this.requestModel(run, messages, signal, tools);
      if (reply.toolCalls.length === 0) {
        const { content: output, truncated } = reply;
        events.finish(run.id, { status: 'completed', output, truncated });
        return;
      }

      messages.push({
        role: 'assistant',
        content: reply.content === '' ? null : reply.content,
        tool_calls: reply.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        })),
      });
      // 按 index 顺序逐个处理：前一个有结果后才处理下一个
      for (const call of reply.toolCalls) {
        const outcome = await processToolCall(this.deps, run, call, signal);
        if (outcome.kind === 'stop') return;
        messages.push({ role: 'tool', tool_call_id: call.id, content: outcome.content });
      }
    }
  }
  // endregion 执行循环

  /** 工单计划只提交一个工具调用，工具结果只表示授权。 */
  private async runTaskTicket(
    run: Run,
    plan: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<void> {
    const { db, events } = this.deps;
    const messages: ChatMessage[] = [{ role: 'user', content: run.input }];
    const savedCall = findToolCallByName(db, run.id, requestTicket.name);
    let call: ModelToolCall;
    let result: string;
    if (savedCall === undefined) {
      incrementSteps(db, run.id, now());
      const reply = await this.requestModel(
        run,
        messages,
        signal,
        toolDefinitions([requestTicket]),
      );
      const [requested] = reply.toolCalls;
      if (
        reply.toolCalls.length !== 1 ||
        requested?.name !== requestTicket.name ||
        !matchesTicketPlan(requested.arguments, plan)
      ) {
        throw new ModelError('llm_error', '模型未按原计划申请工单');
      }
      const outcome = await processToolCall(this.deps, run, requested, signal, requestTicket);
      if (outcome.kind === 'stop') return;
      call = requested;
      result = outcome.content;
    } else {
      call = savedCall;
      const savedMessages = listMessages(db, run.sessionId).filter(
        (message) => message.runId === run.id,
      );
      const toolIndex = savedMessages.findIndex((message) => message.toolCallId === savedCall.id);
      const toolMessage = savedMessages[toolIndex];
      const finalReply = savedMessages
        .slice(toolIndex + 1)
        .find((message) => message.role === 'assistant');
      if (toolMessage !== undefined && finalReply !== undefined) {
        events.finish(run.id, { status: 'completed', output: finalReply.content });
        return;
      }
      if (toolMessage !== undefined) {
        result = toolMessage.content;
      } else {
        const outcome = await resumeToolCall(this.deps, run, savedCall, requestTicket, signal);
        if (outcome.kind === 'stop') return;
        result = outcome.content;
      }
    }

    messages.push(
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.arguments },
          },
        ],
      },
      { role: 'tool', tool_call_id: call.id, content: result },
    );
    incrementSteps(db, run.id, now());
    const reply = await this.requestModel(run, messages, signal, []);
    events.finish(run.id, { status: 'completed', output: reply.content });
  }

  // region 请求模型
  /** 文字边到达边写入 message.delta；结束后把整段文字存为一条 assistant 消息。 */
  private async requestModel(
    run: Run,
    messages: ChatMessage[],
    signal: AbortSignal,
    tools: ToolDefinition[],
  ): Promise<ModelReply> {
    const { config, db, events } = this.deps;
    const messageId = newId('msg');

    const reply = await streamChat(config.llm, {
      messages,
      tools,
      signal,
      onTextDelta: (delta) => {
        events.append(run.id, 'message.delta', { message_id: messageId, delta });
      },
    });

    if (run.agentSnapshot === null && tools.length === 0 && reply.toolCalls.length > 0) {
      throw new ModelError('llm_error', '模型重复申请工单');
    }
    if (reply.content !== '') {
      events.append(
        run.id,
        'message.completed',
        { message_id: messageId, content: reply.content },
        () =>
          insertMessage(db, {
            id: messageId,
            sessionId: run.sessionId,
            runId: run.id,
            role: 'assistant',
            content: reply.content,
            createdAt: now(),
          }),
      );
    }
    return reply;
  }
  // endregion 请求模型

  /**
   * 交给模型的上下文：会话里此前的用户输入和模型回复（含本任务的输入）。
   * 以前任务的工具调用细节不再带上，模型只需要知道最终说了什么。
   */
  private conversationOf(run: Run): ChatMessage[] {
    const messages = listMessages(this.deps.db, run.sessionId).flatMap((message): ChatMessage[] => {
      if (message.role === 'user') return [{ role: 'user', content: message.content }];
      if (message.role === 'assistant') return [{ role: 'assistant', content: message.content }];
      return [];
    });
    if (run.agentSnapshot !== null) {
      messages.unshift({ role: 'system', content: run.agentSnapshot.instructions });
    }
    return messages;
  }
}

function toRunError(error: unknown): RunError {
  if (error instanceof ModelError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    };
  }
  console.error('任务执行时出现未预期的错误：', error);
  return { code: 'internal_error', message: '服务内部错误' };
}
