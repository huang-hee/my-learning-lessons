import { useState } from 'react';
import {
  AgentApiError,
  cancelRun,
  createRun,
  decideToolCall,
  sameOriginApi,
  type AgentApi,
} from './agentApi.ts';
import { canApprove, canCancel, canSend } from './runState.ts';
import { ToolCard } from './ToolCard.tsx';
import { useRun } from './useRun.ts';
import { useRunTools } from './useRunTools.ts';

// 模拟模型按输入里的场景标记决定怎么回复，见 packages/mock-llm
const SCENARIOS = [
  { input: '[[scenario:tool-approval]] 帮我记一下购物清单', label: '保存笔记（需要确认）' },
  { input: '[[scenario:slow-tool]] 执行一个耗时任务', label: '慢工具（5 秒）' },
  { input: '[[scenario:tool-error]] 算一下 1/0', label: '工具出错' },
];

const STATUS_TEXT = {
  queued: '排队中',
  running: '执行中',
  waiting_approval: '等待确认',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
} as const;

function describe(cause: unknown): string {
  return cause instanceof AgentApiError
    ? `${cause.message}（${cause.status}）`
    : '网络出错，请重试';
}

/** 示例页：发起任务、显示回复和工具卡片。这个文件是现成的，练习里不用改 */
export function App({ api = sameOriginApi }: { api?: AgentApi }) {
  const [runId, setRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useRun(runId, api);
  const tools = useRunTools(runId, api);
  const idle = runId === null || canSend(run);
  const waiting = run.toolCalls.find((call) => canApprove(run, call.callId));

  async function start(input: string) {
    setError(null);
    try {
      setRunId((await createRun(api, input)).id);
    } catch (cause) {
      setError(describe(cause));
    }
  }

  async function stop() {
    if (runId === null) return;
    try {
      await cancelRun(api, runId);
    } catch (cause) {
      setError(describe(cause));
    }
  }

  // 模拟另一个标签页抢先拒绝，再从这个页面批准：服务端返回 409 approval_conflict
  async function conflict(callId: string) {
    if (runId === null) return;
    await decideToolCall(api, runId, callId, { decision: 'reject' }).catch(() => {});
    tools.approve(callId);
  }

  return (
    <main className="page">
      <header>
        <h1>工具调用卡片与人工确认</h1>
        <div className="page__scenarios">
          {SCENARIOS.map(({ input, label }) => (
            <button key={input} type="button" disabled={!idle} onClick={() => void start(input)}>
              {label}
            </button>
          ))}
        </div>
      </header>

      {error !== null && (
        <p role="alert" className="page__error">
          {error}
        </p>
      )}

      {runId !== null && (
        <section className="page__run" aria-label="任务">
          <p className="page__status">
            任务状态：<strong>{STATUS_TEXT[run.status]}</strong>
            {run.error !== null && `（${run.error.message}）`}
          </p>
          {run.messages.map((message) => (
            <p key={message.id} className="page__message">
              {message.text}
            </p>
          ))}
          {run.toolCalls.map((call) => (
            <ToolCard
              key={call.callId}
              call={call}
              canDecide={canApprove(run, call.callId)}
              runEnded={canSend(run)}
              submission={tools.submissionOf(call.callId)}
              onApprove={(args) => tools.approve(call.callId, args)}
              onReject={() => tools.reject(call.callId)}
            />
          ))}
          <div className="page__actions">
            {canCancel(run) && (
              <button type="button" className="secondary" onClick={() => void stop()}>
                停止任务
              </button>
            )}
            {waiting !== undefined && (
              <button
                type="button"
                className="secondary"
                onClick={() => void conflict(waiting.callId)}
              >
                模拟冲突：另一处先拒绝
              </button>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
