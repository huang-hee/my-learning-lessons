import { execFileSync, spawn } from 'node:child_process';
import { access, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const mine = args[0] === '--mine';
if (args.length > (mine ? 1 : 0)) {
  console.error('用法：node lessons/stage-6/6-12-sdk-design/examples/external.mjs [--mine]');
  process.exit(2);
}

const lesson = fileURLToPath(new URL('..', import.meta.url));
const workspace = fileURLToPath(new URL('../../../../workspace/6.12/src', import.meta.url));
const service = fileURLToPath(
  new URL(
    '../../../stage-4/4-20-knowledge-base-agent/solution/knowledge_server.py',
    import.meta.url,
  ),
);
const tsc = join(lesson, 'node_modules/typescript/bin/tsc');
const temp = await mkdtemp(join(tmpdir(), 'mll-sdk-external-'));

function run(cmd, args, cwd, capture = false) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    env: { ...process.env, npm_config_cache: join(temp, '.npm-cache') },
  });
}

async function findOrigin(server) {
  const lines = createInterface({ input: server.stdout, signal: AbortSignal.timeout(8000) });
  try {
    for await (const line of lines) {
      const origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (origin) return origin;
    }
    throw new Error('4.20 服务未打印就绪地址。');
  } finally {
    lines.close();
  }
}

let server;
let closed;
try {
  const solution = join(lesson, 'solution');
  const packageDir = join(temp, 'sdk');
  await mkdir(packageDir);
  for (const file of ['package.json', 'README.md']) {
    await copyFile(join(solution, file), join(packageDir, file));
  }
  let config = join(solution, 'tsconfig.build.json');
  if (mine) {
    const entry = join(workspace, 'index.ts');
    await access(entry).catch((error) => {
      throw new Error('找不到 workspace/6.12/src/index.ts。先运行 pnpm lesson start 6.12。', {
        cause: error,
      });
    });
    const learnerConfig = join(temp, 'tsconfig.learner.json');
    await writeFile(
      learnerConfig,
      JSON.stringify({
        extends: config,
        compilerOptions: {
          rootDir: workspace,
          typeRoots: [join(lesson, 'node_modules/@types')],
        },
        include: [entry],
      }),
    );
    config = learnerConfig;
  }
  run(process.execPath, [tsc, '-p', config, '--outDir', join(packageDir, 'dist')], lesson);
  const pack = run(
    'npm',
    ['pack', packageDir, '--json', '--ignore-scripts', '--offline', '--pack-destination', temp],
    temp,
    true,
  );
  const [{ filename }] = JSON.parse(pack);
  await writeFile(join(temp, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  run(
    'npm',
    [
      'install',
      join(temp, filename),
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--no-package-lock',
    ],
    temp,
    true,
  );
  await copyFile(new URL('consumer.ts', import.meta.url), join(temp, 'consumer.ts'));
  run(
    process.execPath,
    [
      tsc,
      '--ignoreConfig',
      '--module',
      'nodenext',
      '--target',
      'es2024',
      '--strict',
      '--types',
      'node',
      '--typeRoots',
      join(lesson, 'node_modules/@types'),
      '--noEmit',
      'consumer.ts',
    ],
    temp,
  );
  console.log('外部项目：已安装本地压缩包，类型检查通过');

  server = spawn(
    'python3',
    ['-B', service, '--db', join(temp, 'policy.sqlite3'), '--port', '0', '--seed'],
    {
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 30000,
    },
  );
  let spawnError;
  server.on('error', (error) => {
    spawnError = error;
  });
  closed = new Promise((resolve) => server.once('close', resolve));
  const origin = await findOrigin(server).catch((error) => {
    throw spawnError ?? error;
  });
  run(process.execPath, ['consumer.ts', origin], temp);
} finally {
  if (server) {
    server.kill();
    await closed;
  }
  await rm(temp, { recursive: true, force: true });
}
