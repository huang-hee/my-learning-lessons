import type { Policy } from './storage.ts';

// #region check-policy
export function checkPolicy(input: unknown): Policy {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('制度必须是 JSON 对象');
  }

  const { version, nightlyCap, humanReview } = input as Record<string, unknown>;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    throw new Error('制度版本必须是正整数');
  }
  if (typeof nightlyCap !== 'number' || !Number.isSafeInteger(nightlyCap) || nightlyCap < 1) {
    throw new Error('每晚上限必须是正整数');
  }
  if (humanReview !== true) {
    throw new Error('答复必须保留人工确认');
  }
  return { version, nightlyCap, humanReview };
}
// #endregion check-policy

export function release(_root: string, _commit: string, _input: unknown): void {
  void [_root, _commit, _input];
  // 在这里完成检查、构建和切换。
}

export function rollback(_root: string, _commit: string): void {
  void [_root, _commit];
  // 在这里切回已归档的产物。
}
