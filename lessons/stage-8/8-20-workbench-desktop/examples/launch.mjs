/**
 * 构建页面，再打开窗口或打成安装包。
 *
 * 用法：node launch.mjs <工程目录> [--bundle]
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [target, flag] = process.argv.slice(2);
const project = path.resolve(target);

function run(command, args, env = process.env) {
  // Windows 上的 npm 是 .cmd 文件，要经过 shell 才能启动
  const shell = process.platform === 'win32' && command === 'npm';
  const done = spawnSync(command, args, { cwd: project, env, shell, stdio: 'inherit' });
  if (done.status !== 0) process.exit(done.status ?? 1);
}

const builder = fileURLToPath(new URL('./web/build.mjs', import.meta.url));
run('node', [builder, path.join(project, 'target/page')]);

// region overlay
// 判题用 web/ 里的占位页，窗口用刚构建的页面。其余配置都来自 tauri.conf.json
const overlay = JSON.stringify({ build: { frontendDist: 'target/page' } });
// endregion overlay

if (flag === '--bundle') {
  writeFileSync(path.join(project, 'target/overlay.json'), overlay);
  const cli = ['exec', '--yes', '--package=@tauri-apps/cli@2.13.1', '--', 'tauri', 'build'];
  const options = ['--debug', '--features', 'desktop', '--config', 'target/overlay.json'];
  run('npm', [...cli, ...options, '--', '--locked']);
} else {
  const env = { ...process.env, TAURI_CONFIG: overlay };
  run('cargo', ['run', '--locked', '--quiet', '--features', 'desktop'], env);
}
