import { once } from 'node:events';
import { get, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RunEvent } from '../src/event-log.ts';

/** 只监听本机、端口由系统分配，返回这次的地址 */
export async function listen(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function connect(base: string, after = 0): Promise<IncomingMessage> {
  const request = get(`${base}/events?after=${after}`);
  const [response] = (await once(request, 'response')) as [IncomingMessage];
  // 任何一方中途断开都会触发 error，读的一方按提前结束处理
  response.on('error', () => {});
  return response;
}

/** 逐条读事件。跳出循环就会断开连接；服务端中途断开时循环正常结束 */
export async function* readEvents(response: IncomingMessage): AsyncGenerator<RunEvent> {
  let buffer = '';
  response.setEncoding('utf8');
  try {
    for await (const chunk of response) {
      buffer += chunk;
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const text of frames) {
        const data = text.split('\n').find((line) => line.startsWith('data: '));
        if (data !== undefined) yield JSON.parse(data.slice(6)) as RunEvent;
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') throw error;
  }
}
