// 把字节流按行切开：先解码成文字，再按换行切成一行一行。

// region split-lines
/** 把一段段文字切成一行一行：跨片的行拼起来，空行保留，最后一行没有换行也输出。 */
export function splitLines(): TransformStream<string, string> {
  let buffer = ''; // 还没遇到换行的半行，等下一片接着拼

  return new TransformStream({
    transform(chunk, controller) {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop() ?? ''; // 最后一段后面没有换行，留着
      for (const line of lines) controller.enqueue(line);
    },
    flush(controller) {
      if (buffer !== '') controller.enqueue(buffer); // 流结束了：最后一行没有换行也要输出
    },
  });
}
// endregion split-lines

/** 起始版本：一开始就把所有字节读完，每一片单独解码，再交给 splitLines。 */
export function lines(body: ReadableStream<Uint8Array>): ReadableStream<string> {
  const text = new ReadableStream<string>({
    async start(controller) {
      const reader = body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        controller.enqueue(new TextDecoder().decode(value));
      }
      controller.close();
    },
  });
  return text.pipeThrough(splitLines());
}
