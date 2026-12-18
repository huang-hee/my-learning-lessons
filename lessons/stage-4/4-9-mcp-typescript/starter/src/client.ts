import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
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

export function connectToolClient(transport: Transport): Promise<Client> {
  void transport;
  return Promise.reject(new Error('先完成 MCP 握手'));
}

export function listAllTools(client: Pick<Client, 'listTools'>): Promise<Tool[]> {
  void client;
  return Promise.resolve([]);
}
