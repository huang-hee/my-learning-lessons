import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { fileURLToPath } from 'node:url';
import type { Directory } from './server.ts';

// 握手失败时 SDK 也可能发起关闭。让后来调用者等同一次清理。
class DirectoryTransport extends StdioClientTransport {
  #closing?: Promise<void>;

  override close(): Promise<void> {
    return (this.#closing ??= super.close());
  }
}

// #region local
export function directoryTransport(directory: Directory): StdioClientTransport {
  return new DirectoryTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('./server-entry.ts', import.meta.url)), directory],
    stderr: 'inherit',
  });
}
// #endregion local

// #region connect
const REQUEST_TIMEOUT = { timeout: 5000 };

export async function connectToolClient(transport: Transport): Promise<Client> {
  const client = new Client({ name: 'policy-host', version: '1.0.0' });

  try {
    await client.connect(transport, REQUEST_TIMEOUT);
    if (client.getServerCapabilities()?.tools === undefined) {
      throw new Error('服务没有声明 tools 能力');
    }
    return client;
  } catch (error) {
    try {
      await client.close();
    } catch {
      // 保留连接失败或能力不匹配的原始错误。
    }
    throw error;
  }
}
// #endregion connect

// #region list
export async function listAllTools(client: Pick<Client, 'listTools'>): Promise<Tool[]> {
  const tools: Tool[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;

  for (let page = 0; page < 50; page++) {
    const result = await client.listTools(
      cursor === undefined ? undefined : { cursor },
      REQUEST_TIMEOUT,
    );
    tools.push(...result.tools);

    cursor = result.nextCursor;
    if (cursor === undefined) return tools;
    if (seen.has(cursor)) throw new Error('服务重复返回相同的游标');
    seen.add(cursor);
  }

  throw new Error('工具列表超过分页上限');
}
// #endregion list
