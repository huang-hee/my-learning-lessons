import type { NodeKey } from 'lexical';
import type { Option } from './options.ts';

export type Trigger = {
  key: NodeKey;
  start: number;
  end: number;
  term: string;
  choices: Option[];
};

export function sameTrigger(left: Trigger | null, right: Trigger | null): boolean {
  return (
    left?.key === right?.key &&
    left?.start === right?.start &&
    left?.end === right?.end &&
    left?.term === right?.term
  );
}

export function $getTrigger(): Trigger | null {
  return null;
}
