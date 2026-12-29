import type { Client, Transport } from '@modelcontextprotocol/client';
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

export function connectToolClient(transport: Transport): Promise<Client> {
  // TODO：连接服务，确认它有 tools 能力；失败时关闭连接。
  void transport;
  return Promise.reject(new Error('先完成 connectToolClient'));
}
