export type AskResult =
  { status: 'answered'; answer: string; traceId?: string } | { status: 'refused'; reason: string };

export interface Client {
  ask(input: { question: string }, options?: { signal?: AbortSignal }): Promise<AskResult>;
  document(key: { kbId: string; docId: string; version: number }): Promise<string>;
  /** @deprecated 改用 `document({ kbId, docId, version })`，2.0 会删除 */
  read(kbId: string, docId: string, version: number): Promise<string>;
}

export function createClient(options: { origin: string; timeoutMs?: number }): Client;
