import { closeHttp, startHttp } from './http.ts';
import { createDesk } from './index.ts';

const port = Number(process.argv[2] ?? '0');
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('端口须为 0～65535 的整数，0 由系统分配');
}
const { server, url } = await startHttp(createDesk(), port);
console.log(`差旅核对台 ${url}`);
console.log('使用模拟角色请求，按 Ctrl+C 结束');
process.once('SIGINT', () => void closeHttp(server));
