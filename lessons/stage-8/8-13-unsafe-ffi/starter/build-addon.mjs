import { execFileSync } from 'node:child_process';
import { copyFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export function buildAddon() {
  const extensions = { darwin: '.dylib', linux: '.so' };
  const extension = extensions[process.platform];
  if (!extension) {
    throw new Error('本课的原生构建脚本支持 macOS 和 Linux');
  }
  const target = join(import.meta.dirname, 'target', 'node-addon');
  const output = execFileSync(
    'cargo',
    [
      'build',
      '--locked',
      '--lib',
      '--features',
      'node-addon',
      '--target-dir',
      target,
      '--message-format=json',
    ],
    { cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const libraries = output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter(
      (message) =>
        message.reason === 'compiler-artifact' &&
        message.target.name === 'policy_native' &&
        message.target.crate_types.includes('cdylib'),
    )
    .flatMap((message) => message.filenames);
  const library = libraries.find((file) => file.endsWith(extension));
  if (!library) throw new Error('Cargo 没有生成动态库');
  const addon = join(target, 'policy_native.node');
  const staging = join(target, `policy_native.${process.pid}.node`);
  try {
    copyFileSync(library, staging);
    renameSync(staging, addon);
  } finally {
    rmSync(staging, { force: true });
  }
  return addon;
}

if (import.meta.main) console.log(buildAddon());
