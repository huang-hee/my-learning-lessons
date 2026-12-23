import { describe, expect, it } from 'vitest';
import { EventTooLargeError, readSseData } from '../src/llm/sse.ts';

function streamOf(parts: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const part of parts)
        controller.enqueue(typeof part === 'string' ? encoder.encode(part) : part);
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<string[]> {
  const result: string[] = [];
  for await (const data of readSseData(stream)) result.push(data);
  return result;
}

describe('读取 SSE 的 data', () => {
  it.each([
    ['一直没有换行', [`data: ${'x'.repeat(700_000)}`, 'x'.repeat(700_000)]],
    ['很多行 data，没有空行', Array.from({ length: 12 }, () => `data: ${'x'.repeat(100_000)}\n`)],
  ])('单个事件超过 1 MiB 时报错，不会无限占用内存（%s）', async (_name, parts) => {
    await expect(collect(streamOf(parts))).rejects.toThrow(EventTooLargeError);
  });

  it('分片切在任意位置也能拼出完整的消息', async () => {
    expect(await collect(streamOf(['da', 'ta: {"a"', ':1}\n', '\ndata: [DONE]\n\n']))).toEqual([
      '{"a":1}',
      '[DONE]',
    ]);
  });

  it('一个汉字的字节被切开时不会出现乱码', async () => {
    const bytes = new TextEncoder().encode('data: 你好\n\n');
    expect(await collect(streamOf([bytes.slice(0, 7), bytes.slice(7)]))).toEqual(['你好']);
  });

  it('支持 \\r\\n 换行、多行 data，忽略注释和其他字段', async () => {
    const text = ': ping\r\nevent: x\r\ndata: 第一行\r\ndata: 第二行\r\nid: 3\r\n\r\n';
    expect(await collect(streamOf([text]))).toEqual(['第一行\n第二行']);
  });
});

describe('读取 SSE 的 data：各种行结束符', () => {
  it('单独的 CR 也是行结束符', async () => {
    expect(await collect(streamOf(['data: a\r\rdata: b\r\r']))).toEqual(['a', 'b']);
  });

  it('CRLF 被切在两块之间时只算一个行结束符', async () => {
    expect(await collect(streamOf(['data: a\r', '\n\r', '\ndata: b\r\n\r\n']))).toEqual(['a', 'b']);
  });

  it('流以单独的 CR 结束时，最后一条消息也能读到', async () => {
    expect(await collect(streamOf(['data: [DONE]\r\r']))).toEqual(['[DONE]']);
  });
});
