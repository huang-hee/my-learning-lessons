import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';

const servingModes = ['unavailable', 'old', 'ready'];
let mode = process.argv[2];
if (mode !== 'idle' && !servingModes.includes(mode)) {
  console.error('用法：node examples/local-lab.mjs idle|unavailable|old|ready');
  process.exit(1);
}

const loopback = '127.0.0.1';
const names = new Map([
  ['travel.test', true],
  ['travle.test', false],
]);

function encodeQuestion(name) {
  const labels = name.split('.').flatMap((label) => [label.length, ...Buffer.from(label)]);
  // 根标签、查询类型 A、类 IN。
  return Buffer.from([...labels, 0, 0, 1, 0, 1]);
}

function answerDns(query) {
  if (query.length < 12 || query.readUInt16BE(4) !== 1) return null;
  for (const [name, present] of names) {
    const question = encodeQuestion(name);
    if (!query.subarray(12, 12 + question.length).equals(question)) continue;
    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2);
    // QR=1 表示响应，AA=1 声明本进程负责这条记录。RCODE 3 表示 NXDOMAIN。
    header.writeUInt16BE(present ? 0x8400 : 0x8403, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(Number(present), 6);
    // 指针指向问题里的域名。随后是 A、IN、TTL 0、4 字节 IPv4 地址。
    const answer = Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4, 127, 0, 0, 1]);
    return Buffer.concat(present ? [header, question, answer] : [header, question]);
  }
  return null;
}

const dns = createSocket('udp4');
dns.on('message', (query, remote) => {
  const response = answerDns(query);
  if (response !== null) dns.send(response, remote.port, remote.address);
});
dns.bind(0, loopback);
await once(dns, 'listening');
console.log(`LAB_PID=${process.pid} DNS_PORT=${dns.address().port}`);

if (mode === 'idle') {
  console.log('HTTP=idle（进程运行中，尚未监听 TCP）');
} else {
  const http = createServer((req, res) => {
    let body;
    if (req.method !== 'GET' || req.url !== '/policy') {
      res.statusCode = 404;
      body = { code: 'ROUTE_NOT_FOUND' };
    } else if (mode === 'unavailable') {
      res.statusCode = 503;
      body = { code: 'POLICY_UNAVAILABLE' };
    } else {
      body = {
        libraryId: 'travel',
        documentId: 'expense-policy',
        version: mode === 'old' ? 1 : 2,
        nightlyLimitCny: mode === 'old' ? 500 : 650,
      };
    }
    console.log(`${req.method} ${req.url} -> ${res.statusCode}`);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  });
  http.listen(0, loopback);
  await once(http, 'listening');
  console.log(`HTTP_PORT=${http.address().port} MODE=${mode}`);
  const terminal = createInterface({ input: process.stdin });
  terminal.on('line', (line) => {
    const next = line.trim();
    if (!servingModes.includes(next)) {
      console.log('输入 unavailable、old 或 ready 切换响应，再按回车。');
      return;
    }
    mode = next;
    console.log(`MODE=${mode}`);
  });
}
