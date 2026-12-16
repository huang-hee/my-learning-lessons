// 任务失败时给用户看的说明，错误码见 projects/agent-core/spec 的「错误码汇总」。
// 这个文件是现成的，练习里不用改。
import type { ErrorObject } from './events.ts';

// region describe
const RUN_ERROR_TEXT: Record<string, string> = {
  llm_timeout: '模型太久没有响应',
  llm_rate_limited: '模型请求太频繁',
  llm_error: '模型服务出错了',
  llm_stream_interrupted: '模型的回复中途断开了',
  max_steps_exceeded: '任务步骤太多，已中止',
  server_restarted: '服务重启，任务中断了',
  tool_timeout: '工具执行超时，任务已中止',
  internal_error: '服务内部出错了',
};

/** 按错误码给出说明；不认识的错误码用服务端给的 message。限流时带上多久以后可以再试 */
export function describeRunError(error: ErrorObject | null): string {
  if (error === null) return '任务失败了';
  const text = RUN_ERROR_TEXT[error.code] ?? error.message;
  const retryAfter = error.details?.['retry_after'];
  return typeof retryAfter === 'number' ? `${text}，${retryAfter} 秒后可以重新发送` : text;
}
// endregion describe
