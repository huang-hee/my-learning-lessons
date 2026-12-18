import type { Policy } from './storage.ts';

export function checkPolicy(input: unknown): Policy {
  return input as Policy;
}

export function release(_root: string, _commit: string, _input: unknown): void {
  void [_root, _commit, _input];
  // 在这里完成检查、构建和切换。
}

export function rollback(_root: string, _commit: string): void {
  void [_root, _commit];
  // 在这里切回已归档的产物。
}
