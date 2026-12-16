// Agent 服务特有的指标：用户等第一个字等了多久、字出得多快、用了多少 token、工具靠不靠谱。

// region imports
import type { Registry } from './metrics.ts';
// endregion imports

// region types
export interface TurnInfo {
  model: string;
  userId: string;
  sessionId: string;
}

/** 一轮回复：从收到请求开始，到最后一段发完结束 */
export interface Turn {
  /** 每发给客户端一段文字调用一次，chars 是这段的字数 */
  text(chars: number): void;
  /** 模型每返回一次用量调用一次（调了工具的话一轮里会有好几次） */
  usage(tokens: { input: number; output: number }): void;
  /** 回复结束，正常结束和出错都要调用 */
  end(): void;
}

export interface ToolCall {
  end(outcome: 'ok' | 'error'): void;
}

export interface AgentMetrics {
  startTurn(info: TurnInfo): Turn;
  startTool(name: string): ToolCall;
}
// endregion types

// region buckets
// 单位一律用秒；桶的上界按「用户能感觉到的差别」来分，P95 的精度取决于它们
const LATENCY_BUCKETS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10, 30, 60];
// endregion buckets

// region create
// 第 4 步：现在只记了每轮的总耗时，还按用户、按会话分开记。
// 改成：首字时间、总耗时、每秒字数各一个直方图，token 和工具调用各一个计数器，标签里不放用户和会话
export function createAgentMetrics(
  registry: Registry,
  now: () => number = () => performance.now(),
): AgentMetrics {
  const duration = registry.histogram(
    'agent_turn_duration_seconds',
    '收到请求到回复发完',
    LATENCY_BUCKETS,
  );
  // endregion create

  // region turn
  function startTurn({ model, userId, sessionId }: TurnInfo): Turn {
    // 想按用户、按会话看每轮的耗时
    const labels = { model, user: userId, session: sessionId };
    const startedAt = now();
    return {
      text() {},
      usage() {},
      end() {
        duration.observe((now() - startedAt) / 1000, labels);
      },
    };
  }
  // endregion turn

  // region tool
  function startTool(name: string): ToolCall {
    void name;
    return { end() {} };
  }

  return { startTurn, startTool };
  // endregion tool
}
