import { Client, type Transport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';
import type { Directory } from './server.ts';

// #region local
export function directoryTransport(directory: Directory): StdioClientTransport {
  return new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('./server-entry.ts', import.meta.url)), directory],
  });
}
// #endregion local

// #region connect
export async function connectToolClient(transport: Transport): Promise<Client> {
  const client = new Client(
    { name: 'policy-host', version: '1.0.0' },
    { versionNegotiation: { mode: 'auto' } },
  );
  try {
    await client.connect(transport, { timeout: 5000 });
    if (client.getServerCapabilities()?.tools === undefined) {
      throw new Error('服务没有声明 tools 能力');
    }
    return client;
  } catch (error) {
    // 关闭时再出错也不管，调用方要看到的是连不上的原因
    await Promise.allSettled([client.close()]);
    throw error;
  }
}
// #endregion connect
