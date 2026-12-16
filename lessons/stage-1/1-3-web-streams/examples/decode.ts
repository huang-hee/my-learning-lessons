// 一个汉字的字节被分在两片里：每片单独解码会出乱码，让解码器记住没解完的字节就不会。
// 在课程目录 lessons/stage-1/1-3-web-streams 下运行：node examples/decode.ts

// region decode
const bytes = new TextEncoder().encode('你好'); // UTF-8 里每个汉字 3 个字节，一共 6 个
const pieces = [bytes.slice(0, 2), bytes.slice(2, 4), bytes.slice(4)]; // 每片 2 个字节
console.log(`字节：${bytes.length} 个，切成 ${pieces.length} 片，每片 2 个`);

const separately = pieces.map((piece) => new TextDecoder().decode(piece)).join('');
console.log(`① 每片单独 decode：${separately}`);

const decoder = new TextDecoder();
const streamed =
  pieces.map((piece) => decoder.decode(piece, { stream: true })).join('') + decoder.decode();
console.log(`② 同一个解码器，decode 时传 { stream: true }：${streamed}`);

const body = new ReadableStream<Uint8Array>({
  start(controller) {
    for (const piece of pieces) controller.enqueue(piece);
    controller.close();
  },
});
let text = '';
for await (const chunk of body.pipeThrough(new TextDecoderStream())) text += chunk;
console.log(`③ TextDecoderStream：${text}`);
// endregion decode
