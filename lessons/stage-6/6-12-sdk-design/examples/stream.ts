/** 把流式回答设计成公开接口。node examples/stream.ts */
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { SdkError, type AskResult } from '../solution/src/index.ts';

// #region interface
/** 流里的一项。最后一项一定是 done，带着和 ask() 一样的完整结果 */
type AskEvent = { type: 'text'; text: string } | { type: 'done'; result: AskResult };
type AskStream = (question: string, signal?: AbortSignal) => AsyncIterable<AskEvent>;
// #endregion interface

const server = createServer((request, response) => {
  response.on('close', () => {
    if (!response.writableFinished) console.log('   （服务端：对方断开了，停止生成）');
  });
  void (async () => {
    const broken = request.url === '/broken';
    for (const text of ['住宿', '每晚', '最高', '650 元']) {
      response.write(`data: ${JSON.stringify({ type: 'text', text })}\n\n`);
      await sleep(40);
      if (response.closed) return;
      if (broken) {
        response.end();
        return;
      }
    }
    const citation = { kbId: 'travel', docId: 'expense-policy', version: 2, title: '差旅与报销' };
    const quote = '住宿每晚最高报销 650 元。';
    const result: AskResult = {
      status: 'answered',
      answer: '住宿每晚最高 650 元',
      citations: [{ ...citation, section: '住宿标准', start: 9, end: 23, quote }],
    };
    response.end(`data: ${JSON.stringify({ type: 'done', result })}\n\n`);
  })();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// #region generator
function createAskStream(path: string): AskStream {
  return async function* (question, signal) {
    const response = await fetch(origin + path, { method: 'POST', body: question, signal });
    let buffer = '';
    // 离开循环时（读完、break、抛错）response.body 会被取消，连接随之释放
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const messages = buffer.split('\n\n');
      buffer = messages.pop() ?? '';
      for (const message of messages) {
        const event = JSON.parse(message.slice('data: '.length)) as AskEvent;
        yield event;
        if (event.type === 'done') return;
      }
    }
    throw new SdkError('network', '回答没有传完就断开了');
  };
}
// #endregion generator

// #region consume
console.log('① 正常读完');
for await (const event of createAskStream('/')('过夜能报多少？')) {
  console.log('  ', event.type === 'text' ? event.text : `done：${event.result.status}`);
}

console.log('② 拿到第一段就 break');
for await (const event of createAskStream('/')('过夜能报多少？')) {
  console.log('  ', event.type);
  break;
}
await sleep(100);

console.log('③ 传到一半断开');
try {
  for await (const event of createAskStream('/broken')('过夜能报多少？')) {
    console.log('  ', event.type);
  }
} catch (error) {
  console.log('  ', error instanceof SdkError ? `${error.code}：${error.message}` : error);
}
// #endregion consume
server.close();
server.closeAllConnections();
