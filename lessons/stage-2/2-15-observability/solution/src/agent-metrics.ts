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
const SPEED_BUCKETS = [5, 10, 20, 40, 80, 160];
// endregion buckets

// region create
export function createAgentMetrics(
  registry: Registry,
  now: () => number = () => performance.now(),
): AgentMetrics {
  const ttft = registry.histogram(
    'agent_time_to_first_token_seconds',
    '收到请求到发出第一个字',
    LATENCY_BUCKETS,
  );
  const duration = registry.histogram(
    'agent_turn_duration_seconds',
    '收到请求到回复发完',
    LATENCY_BUCKETS,
  );
  const speed = registry.histogram(
    'agent_output_chars_per_second',
    '第一个字到最后一个字之间，每秒发出多少字',
    SPEED_BUCKETS,
  );
  const tokens = registry.counter('agent_tokens_total', '模型用掉的 token 数');
  const toolCalls = registry.counter('agent_tool_calls_total', '工具调用次数，按结果分');
  const toolDuration = registry.histogram(
    'agent_tool_duration_seconds',
    '一次工具调用的耗时',
    LATENCY_BUCKETS,
  );
  // endregion create

  // region turn
  function startTurn({ model }: TurnInfo): Turn {
    // 只用 model 做标签：模型就那么几个。userId、sessionId 每来一个新用户就多一条序列，不能当标签
    const labels = { model };
    const startedAt = now();
    let firstAt: number | undefined;
    let lastAt = startedAt;
    let chars = 0;
    let ended = false;
    return {
      text(count) {
        const at = now();
        if (firstAt === undefined) {
          firstAt = at; // 只有第一段算首字时间，后面的每一段都不能覆盖它
          ttft.observe((at - startedAt) / 1000, labels);
        }
        lastAt = at;
        chars += count;
      },
      usage({ input, output }) {
        tokens.inc({ ...labels, kind: 'input' }, input);
        tokens.inc({ ...labels, kind: 'output' }, output);
      },
      end() {
        if (ended) return;
        ended = true;
        duration.observe((now() - startedAt) / 1000, labels);
        // 只有一段文字时算不出速度，跳过
        if (firstAt !== undefined && lastAt > firstAt) {
          speed.observe(chars / ((lastAt - firstAt) / 1000), labels);
        }
      },
    };
  }
  // endregion turn

  // region tool
  function startTool(name: string): ToolCall {
    const startedAt = now();
    return {
      end(outcome) {
        // 失败率 = outcome="error" 的次数 ÷ 总次数，在监控系统里算，这里只管分开计数
        toolCalls.inc({ tool: name, outcome });
        toolDuration.observe((now() - startedAt) / 1000, { tool: name });
      },
    };
  }

  return { startTurn, startTool };
  // endregion tool
}
