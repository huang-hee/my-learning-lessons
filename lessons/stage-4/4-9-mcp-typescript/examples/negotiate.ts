// 同一个客户端连新旧两种服务，看连接时发出了哪些消息。
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';
import { connectToolClient } from '../solution/src/client.ts';

// #region watch
class WatchedTransport extends StdioClientTransport {
  override send(message: Parameters<StdioClientTransport['send']>[0]): Promise<void> {
    if ('method' in message) console.log(`  发出 ${message.method}`);
    return super.send(message);
  }
}
// #endregion watch

const root = new URL('./', import.meta.url);
const services = [
  { title: '支持新版的服务', args: ['../solution/src/server-entry.ts', 'travel'] },
  { title: '只支持旧版的服务', args: ['servers/old.ts'] },
];
for (const { title, args } of services) {
  console.log(title);
  const [entry = '', ...rest] = args;
  const client = await connectToolClient(
    new WatchedTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL(entry, root)), ...rest],
    }),
  );
  console.log(`  用的版本 ${client.getNegotiatedProtocolVersion()}`);
  const { tools } = await client.listTools();
  console.log(`  工具 ${tools.map(({ name }) => name).join('、')}`);
  await client.close();
}
