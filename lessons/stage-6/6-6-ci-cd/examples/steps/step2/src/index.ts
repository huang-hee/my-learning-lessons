// #region imports
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { artifactPath, replaceCurrent } from './storage.ts';
// #endregion imports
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

// #region release
export function release(root: string, commit: string, input: unknown): void {
  const policy = checkPolicy(input);
  const destination = artifactPath(root, commit);
  const artifact = JSON.stringify({ ...policy, commit }) + '\n';

  if (existsSync(destination)) {
    if (readFileSync(destination, 'utf8') !== artifact) {
      throw new Error('提交 ID 已绑定其他产物');
    }
  } else {
    const releases = dirname(dirname(destination));
    mkdirSync(releases, { recursive: true });
    const draft = mkdtempSync(join(releases, '.build-'));
    try {
      writeFileSync(join(draft, 'policy.json'), artifact);
      renameSync(draft, dirname(destination));
    } finally {
      rmSync(draft, { recursive: true, force: true });
    }
  }

  replaceCurrent(root, commit);
}
// #endregion release

export function rollback(_root: string, _commit: string): void {
  void [_root, _commit];
  // 在这里切回已归档的产物。
}
