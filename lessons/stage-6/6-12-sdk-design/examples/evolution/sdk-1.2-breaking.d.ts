export type AskResult =
  | { status: 'answered'; answer: string }
  | { status: 'refused'; reason: string }
  | { status: 'partial'; answer: string };

export interface Client {
  ask(input: { question: string }): Promise<AskResult>;
  read(kbId: string, docId: string, version: number): Promise<string>;
}

export function createClient(options: { origin: string; tenant: string }): Client;
