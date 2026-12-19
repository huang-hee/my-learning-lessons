import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const examples = dirname(fileURLToPath(import.meta.url));
const target = resolve(process.argv[2] ?? join(examples, '../solution'));
const diagnose = process.argv[3] === '--diagnose';
const scratch = mkdtempSync(join(tmpdir(), 'mll-policy-desktop-'));

try {
  const stagedPolicy = join(scratch, 'solution');
  const stagedDesktop = join(scratch, 'examples', 'desktop');
  const samples = join(scratch, 'samples');
  mkdirSync(stagedPolicy);
  for (const name of ['Cargo.toml', 'Cargo.lock', 'src']) {
    cpSync(join(target, name), join(stagedPolicy, name), { recursive: true });
  }

  cpSync(join(examples, 'desktop'), stagedDesktop, { recursive: true });
  const sampleSource = join(examples, 'samples');
  const v1 = join(sampleSource, 'travel-expense-policy-v1.txt');
  cpSync(sampleSource, samples, {
    recursive: true,
    filter: (path) => !diagnose || path !== v1,
  });
  if (diagnose) {
    const configPath = join(stagedDesktop, 'src-tauri', 'tauri.conf.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const [mainWindow] = config.app.windows;
    config.app.windows.push({
      ...mainWindow,
      label: 'diagnostic',
      title: '差旅制度核对 · 未授权窗口',
    });
    writeFileSync(configPath, JSON.stringify(config, null, 2));
  }
  const manifest = join(stagedDesktop, 'src-tauri', 'Cargo.toml');
  const child = spawn('cargo', ['run', '--locked', '--manifest-path', manifest, '--', samples], {
    stdio: 'inherit',
    env: {
      ...process.env,
      CARGO_TARGET_DIR:
        process.env.CARGO_TARGET_DIR ??
        join(target, 'target', diagnose ? 'tauri-diagnose' : 'tauri-demo'),
    },
  });

  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    process.exitCode = await new Promise((resolveExit, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => {
        resolveExit(code ?? (signal === 'SIGINT' ? 130 : 143));
      });
    });
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
