import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Policy = {
  version: number;
  nightlyCap: number;
  humanReview: true;
};

export type Artifact = Policy & { commit: string };

export function assertCommit(commit: string): void {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) {
    throw new Error('需要完整的 Git 提交 ID');
  }
}

export function artifactPath(root: string, commit: string): string {
  assertCommit(commit);
  return join(root, 'releases', commit, 'policy.json');
}

// #region current
export function replaceCurrent(root: string, commit: string): void {
  assertCommit(commit);
  const scratch = mkdtempSync(join(root, '.current-'));
  try {
    const pointer = join(scratch, 'pointer');
    writeFileSync(pointer, commit + '\n');
    renameSync(pointer, join(root, 'current'));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function readCurrent(root: string): Artifact {
  const commit = readFileSync(join(root, 'current'), 'utf8').trim();
  return JSON.parse(readFileSync(artifactPath(root, commit), 'utf8')) as Artifact;
}
// #endregion current
