// 和服务端说话的地方。它不认识监控，只在约定的时机调用传进来的函数。练习里不用改。

// region error
export class GatewayError extends Error {
  override name = 'GatewayError';
  /** 稳定的短代号，监控和界面都按它分支，不看 message */
  readonly code: string;
  readonly traceId: string;

  constructor(code: string, message: string, traceId: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
    this.traceId = traceId;
  }
}
// endregion error

type Operation = 'load_run' | 'reply';

// region hooks
/** 一次请求从头到尾要通知的几件事 */
export type CallProbe = {
  /** 收到了响应头。没等到时 status 是 0 */
  responded?: (status: number, duration: number) => void;
  /** 这次请求失败了，用户主动取消的不算 */
  failed?: (error: GatewayError) => void;
  chunk?: (text: string) => void;
  /** 读完了，或者停在半路 */
  ended?: (outcome: 'completed' | 'cancelled' | 'interrupted') => void;
};

export type GatewayHooks = {
  /** 发出请求之前调用，返回的几个函数只管这一次请求 */
  onCall?: (call: { operation: Operation; traceId: string }) => CallProbe;
};
// endregion hooks

const hex = (bytes: number) =>
  [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

export type Gateway = ReturnType<typeof createGateway>;

export function createGateway(hooks: GatewayHooks = {}, request: typeof fetch = fetch) {
  // region call
  async function call<Result>(
    operation: Operation,
    url: string,
    init: RequestInit,
    read: (response: Response, onChunk?: (text: string) => void) => Promise<Result>,
  ): Promise<Result> {
    // 2.15 的 traceparent：版本-追踪编号-这一段的编号-采样标记
    const traceId = hex(16);
    const probe = hooks.onCall?.({ operation, traceId }) ?? {};
    const startedAt = performance.now();
    let code = 'network_error';
    try {
      const response = await request(url, {
        ...init,
        headers: { ...init.headers, traceparent: `00-${traceId}-${hex(8)}-01` },
      });
      probe.responded?.(response.status, performance.now() - startedAt);
      code = response.ok && operation === 'reply' ? 'stream_interrupted' : 'server_error';
      if (!response.ok) throw new Error(`返回 ${response.status}`);
      const result = await read(response, probe.chunk);
      probe.ended?.('completed');
      return result;
    } catch (cause) {
      if (code === 'network_error') probe.responded?.(0, performance.now() - startedAt);
      probe.ended?.(init.signal?.aborted ? 'cancelled' : 'interrupted');
      if (init.signal?.aborted) throw cause;
      // 编号和请求在同一个函数里，不管断在哪一步都带得上
      const error = new GatewayError(code, `${operation} 失败`, traceId, { cause });
      probe.failed?.(error);
      throw error;
    }
  }
  // endregion call

  return {
    loadRun: (runId: string) =>
      call(
        'load_run',
        `/api/runs/${runId}`,
        {},
        (response) => response.json() as Promise<{ title: string; steps: number }>,
      ),

    // region reply
    async reply(question: string, onText: (text: string) => void, signal: AbortSignal) {
      const init: RequestInit = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
        signal,
      };
      const reading = call('reply', '/api/reply', init, async (response, onChunk) => {
        const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
        let finished = false;
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
          // 服务端用一个换页符表示正常结束，没等到它连接就关了，说明断在半路
          const text = part.value.replace('\f', '');
          finished ||= text !== part.value;
          onChunk?.(text);
          onText(text);
        }
        if (!finished) throw new Error('没有等到结束标记');
      });
      await reading.catch((error: unknown) => {
        // 用户自己点的停止，不算失败
        if (!signal.aborted) throw error;
      });
    },
    // endregion reply
  };
}
