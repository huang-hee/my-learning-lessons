import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/** 在同一个进程里连上 MCP 服务，走完整的握手和消息往返，不占端口 */
export async function withMcpClient<T>(
  server: McpServer,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'travel-review', version: '1.0.0' });
  try {
    await server.connect(serverSide);
    await client.connect(clientSide);
    return await run(client);
  } finally {
    await client.close();
    await server.close();
  }
}
