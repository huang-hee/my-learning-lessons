import { connectToolClient, directoryTransport } from '../solution/src/client.ts';

// #region inspect
const transport = directoryTransport('travel');
transport.onmessage = (message) => {
  if ('result' in message && 'protocolVersion' in message.result) {
    console.log(`握手响应中的协议版本：${String(message.result.protocolVersion)}`);
  }
};

const client = await connectToolClient(transport);
try {
  console.log(`服务端声明 tools 能力：${client.getServerCapabilities()?.tools !== undefined}`);
  const page = await client.listTools();
  console.log(`第一页：${page.tools.map(({ name }) => name).join('、')}`);
} finally {
  await client.close();
}
// #endregion inspect
