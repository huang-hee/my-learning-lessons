import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function withWorkspace<T>(run: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'mll-desk-'));
  try {
    cpSync(join(import.meta.dirname, 'workbench'), root, { recursive: true });
    execFileSync('pnpm', ['install', '--offline', '--frozen-lockfile', '--ignore-scripts'], {
      cwd: root,
      env: { ...process.env, pnpm_config_store_dir: join(root, 'node_modules', '.store') },
      timeout: 8000,
    });
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
