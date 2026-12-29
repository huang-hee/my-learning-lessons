import { readA } from './cycle-b.mjs';

export function early() {
  return '函数声明已经能用';
}
export const seen = readA();
export const name = 'a';
