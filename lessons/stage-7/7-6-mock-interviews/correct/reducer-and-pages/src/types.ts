export interface RunEvent {
  seq: number;
  text: string;
  last?: boolean;
}

export interface Connection {
  close(): void;
}

export type Connect = (
  runId: string,
  after: number,
  onEvent: (event: RunEvent) => void,
) => Connection;

export interface Snapshot {
  runId: string;
  seq: number;
  text: string;
  done: boolean;
}
