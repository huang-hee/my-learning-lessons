import { request as httpRequest, type IncomingMessage } from 'node:http';

/** 连上事件流但先不读取；resume() 之后读到连接结束，返回收到的全部序号。 */
export async function openStalled(url: string, key: string) {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const request = httpRequest(url, { headers: { Authorization: `Bearer ${key}` } }, resolve);
    request.once('error', reject);
    request.end();
  });
  response.pause();
  return {
    resume: () =>
      new Promise<number[]>((resolve) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (part: string) => (text += part));
        // 服务端因为积压断开这条连接时会触发 error，和正常结束一样：看已经收到的部分
        response.on('error', () => undefined);
        response.once('close', () => {
          // 断开时最后一条可能不完整，只数以空行结束的
          const complete = text.split(/\r\n\r\n|\n\n|\r\r/).slice(0, -1);
          const ids = complete.map((block) => /^id: ?(\d+)$/m.exec(block)?.[1]);
          resolve(ids.filter((id) => id !== undefined).map(Number));
        });
        response.resume();
      }),
  };
}
