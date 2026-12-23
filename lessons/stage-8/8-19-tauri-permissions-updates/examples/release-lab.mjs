/**
 * 更新实验：在本机走完「打包 → 发布 → 检查 → 下载 → 安装 → 重启 → 退回」。
 * 密钥、更新服务和装好的应用都在临时目录里，结束时一起删掉。只支持 macOS。
 *
 * 用法：node release-lab.mjs <工程目录>
 */
import { spawnSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const target = process.argv[2];
if (process.platform !== 'darwin' || !target) {
  console.error('这个实验只能在 macOS 上运行：node release-lab.mjs <工程目录>');
  process.exit(1);
}
const project = path.resolve(target);
const APP = '差旅笔记.app';
const bundles = path.join(project, 'target/debug/bundle');
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'travel-notes-lab-')));
const home = path.join(scratch, 'home');
const installed = path.join(scratch, 'Applications', APP);
mkdirSync(home);

// 实验只用刚生成的密钥，不读取环境里的签名和苹果账号设置
const clean = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(TAURI_SIGNING_|APPLE_)/.test(name)),
);

function tauri(args, env = clean) {
  const cli = ['exec', '--yes', '--package=@tauri-apps/cli@2.13.1', '--', 'tauri', ...args];
  const done = spawnSync('npm', cli, { cwd: project, env, encoding: 'utf8' });
  if (done.status !== 0) {
    throw new Error(`tauri ${args[0]} 失败：\n${done.stdout}\n${done.stderr}`);
  }
}

// region feed
/** 正在发布的版本。manifest 就是 latest.json 的内容，package 是更新包。 */
let published;

const server = createServer((request, response) => {
  if (request.url === '/latest.json') response.end(JSON.stringify(published.manifest));
  else response.end(published.package);
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const base = `http://127.0.0.1:${server.address().port}`;

function publish(release) {
  const { version, notes, signature } = release;
  const platform = `darwin-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}`;
  published = {
    package: release.package,
    manifest: { version, notes, platforms: { [platform]: { url: `${base}/package`, signature } } },
  };
}
// endregion feed

const key = path.join(scratch, 'update.key');

/** 打包一个版本，返回更新包和签名。 */
function build(version, notes, web = path.join(project, 'web')) {
  console.log(`打包 ${version}`);
  // region overlay
  const overlay = {
    version,
    identifier: 'dev.mll.travel-notes.lab',
    build: { frontendDist: web },
    bundle: { createUpdaterArtifacts: true },
    plugins: {
      updater: {
        pubkey: readFileSync(`${key}.pub`, 'utf8').trim(),
        endpoints: [`${base}/latest.json`],
        dangerousInsecureTransportProtocol: true,
      },
      // 实验版不登记链接，免得系统把 travel-notes:// 指到临时目录
      'deep-link': { desktop: { schemes: [] } },
    },
  };
  // endregion overlay
  const args = ['build', '--debug', '--ci', '--features', 'desktop', '--bundles', 'app'];
  tauri([...args, '--config', JSON.stringify(overlay), '--', '--locked'], {
    ...clean,
    TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, 'utf8').trim(),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '',
  });
  const archive = path.join(bundles, 'macos', `${APP}.tar.gz`);
  return {
    version,
    notes,
    package: readFileSync(archive),
    signature: readFileSync(`${archive}.sig`, 'utf8').trim(),
  };
}

/** 启动装好的应用。窗口不显示，做完一轮检查和安装就自己退出。 */
async function launch(title) {
  console.log(`\n${title}`);
  const env = { ...clean, HOME: home, CFFIXED_USER_HOME: home, NO_PROXY: '127.0.0.1' };
  const child = spawn(path.join(installed, 'Contents/MacOS/travel-notes'), ['--lab'], {
    env,
    stdio: ['ignore', 'inherit', 'ignore'],
  });
  const timer = setTimeout(() => child.kill(), 60_000);
  await new Promise((done) => child.on('exit', done));
  clearTimeout(timer);
}

try {
  tauri(['signer', 'generate', '--ci', '--password', '', '--write-keys', key]);
  const first = build('1.0.0', '第一版');
  cpSync(path.join(bundles, 'macos', APP), installed, { recursive: true });
  const second = build('1.1.0', '可以打开链接里的笔记');
  // 1.2.0 的页面一打开就报错，永远走不到 confirm_started
  const broken = path.join(scratch, 'broken-web');
  cpSync(path.join(project, 'web'), broken, { recursive: true });
  rmSync(path.join(broken, 'app.js'));
  const third = build('1.2.0', '这一版的页面是坏的', broken);

  const damaged = Buffer.from(second.package);
  damaged[damaged.length - 1] ^= 1;
  publish({ ...second, package: damaged });
  await launch('一、更新包在路上被改了一个字节');
  publish({ ...second, version: '1.3.0', package: first.package, signature: first.signature });
  await launch('二、拿 1.0.0 的包冒充 1.3.0');
  publish(second);
  await launch('三、正常发布 1.1.0');
  publish(third);
  await launch('四、再次打开，已经是 1.1.0；这时发布了坏的 1.2.0');
  await launch('五、1.2.0 第一次启动');
  await launch('六、1.2.0 第二次启动');
  await launch('七、第三次启动');
  await launch('八、再次打开');
} finally {
  server.close();
  rmSync(scratch, { recursive: true, force: true });
}
