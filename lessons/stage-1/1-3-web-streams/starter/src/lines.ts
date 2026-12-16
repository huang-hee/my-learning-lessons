// 把字节流按行切开：先解码成文字，再按换行切成一行一行。

// region starter
/**
 * 起始版本：每一片单独按 \n 切，丢掉空的部分。跨片的行会被切断，\r 不认，空行也没了。
 * 按课文「动手写」把它改成能处理任意切法的转换流。
 */
export function splitLines(): TransformStream<string, string> {
  return new TransformStream({
    transform(chunk, controller) {
      for (const line of chunk.split('\n')) {
        if (line !== '') controller.enqueue(line);
      }
    },
  });
}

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
// endregion starter
