/**
 * 判题等学习者的代码给出结果时用：写明在等什么，等到超时时说明里就有它，
 * 如「判题等了 5 秒没有等到响应头：先返回流式响应，再逐片读模型」。
 *
 * run 收到一个信号，超时后中止，传给 fetch 可以把请求一起停掉。what 接在「没有等到」后面，可以带上改法。
 */
export async function waitingFor<T>(
  what: string,
  run: (signal: AbortSignal) => Promise<T>,
  seconds = 5,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new Error(
          `判题等了 ${seconds} 秒没有等到${what}\n期望：${seconds} 秒内等到\n实际：一直没有等到`,
        ),
      );
      controller.abort();
    }, seconds * 1000);
  });
  try {
    return await Promise.race([run(controller.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}
