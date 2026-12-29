import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function withQueueFile(run: (path: string) => boolean): void {
  const dir = mkdtempSync(join(tmpdir(), 'local-queue-'));
  try {
    if (!run(join(dir, 'queue.jsonl'))) process.exitCode = 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
