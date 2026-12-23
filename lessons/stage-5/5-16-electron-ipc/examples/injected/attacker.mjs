// 扮演外面的服务器：在本机随机端口上收 UDP 和 TCP，看数据有没有到
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

/** 每种设置各用一个，上一个窗口关掉之后晚到的包就不会算错 */
export async function listenAsAttacker() {
  let packets = '';
  let connections = 0;
  const udp = createSocket('udp4').on('message', (data) => (packets += data.toString('latin1')));
  const tcp = createServer((socket) => {
    connections += 1;
    socket.on('error', () => {}).resume();
  });
  await Promise.all([
    once(udp.bind(0, '127.0.0.1'), 'listening'),
    once(tcp.listen(0, '127.0.0.1'), 'listening'),
  ]);

  return {
    ports: { udp: udp.address().port, tcp: tcp.address().port },
    /** UDP 包里带着数据，或者 TCP 连得上（连上之后就能要到用户名里的数据） */
    async received(data) {
      const arrived = () => packets.includes(btoa(data)) || connections > 0;
      for (let waited = 0; !arrived() && waited < 3000; waited += 100) await delay(100);
      udp.close();
      tcp.close();
      return arrived();
    },
  };
}
