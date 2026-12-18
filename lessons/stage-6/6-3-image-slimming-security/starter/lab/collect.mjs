import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const cwd = fileURLToPath(new URL('.', import.meta.url));
const probe = await readFile(new URL('./probe.mjs', import.meta.url), 'utf8');

const outputDir = await mkdtemp(join(tmpdir(), 'mll-b7-6-3-evidence-'));
const env = { ...process.env, BUILDX_CONFIG: join(outputDir, 'buildx') };

async function docker(...args) {
  const { stdout } = await exec('docker', args, { cwd, env, timeout: 600_000 });
  return stdout.trimEnd();
}

async function localBuilder() {
  const context = await docker('context', 'show');
  let endpoint = process.env.DOCKER_CONTEXT ? undefined : process.env.DOCKER_HOST;
  if (!endpoint) {
    endpoint = await docker(
      'context',
      'inspect',
      '--format',
      '{{.Endpoints.docker.Host}}',
      context,
    );
  }
  if (!/^(unix|npipe):\/\//.test(endpoint)) {
    throw new Error('请在本机 Docker 引擎上运行实验');
  }
  return context;
}

async function waitForProbe(container) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      return JSON.parse(
        await docker('exec', container, 'node', '--input-type=module', '-e', probe),
      );
    } catch (error) {
      if (attempt === 29) throw error;
      await delay(200);
    }
  }
}

// region evidence
async function inspectImage(tag) {
  const [inspect] = JSON.parse(await docker('image', 'inspect', tag));
  const history = await docker(
    'image',
    'history',
    '--no-trunc',
    '--format',
    '{{.Size}}\t{{.CreatedBy}}',
    tag,
  );
  return {
    imageId: inspect.Id,
    platform: `${inspect.Os}/${inspect.Architecture}${inspect.Variant ? `/${inspect.Variant}` : ''}`,
    sizeBytes: inspect.Size,
    configuredUser: inspect.Config.User ?? '',
    history,
  };
}

async function inventory(container) {
  const debianPackages = await docker(
    'exec',
    container,
    'dpkg-query',
    '-W',
    '-f=${db:Status-Abbrev}\t${Package}\t${Version}\t${Architecture}\n',
  );
  const runtime = await docker('exec', container, 'node', '--version');
  return {
    packages: debianPackages
      .split('\n')
      .filter((line) => line.startsWith('ii '))
      .map((line) => line.slice(line.indexOf('\t') + 1))
      .sort(),
    runtime,
  };
}
// endregion evidence

const builder = await localBuilder();
const suffix = randomUUID();
const createdImages = [];
const createdContainers = [];

async function collect(role, file) {
  const name = `mll-b7-6-3-${role}-${suffix}`;
  const tag = `${name}:lab`;
  if (await docker('image', 'ls', '--quiet', '--filter', `reference=${tag}`)) {
    throw new Error(`本次标签已存在：${tag}`);
  }
  console.log(`构建 ${role}…`);
  await docker(
    'build',
    '--builder',
    builder,
    '--load',
    '--network=none',
    '-f',
    file,
    '-t',
    tag,
    '.',
  );
  createdImages.push(tag);

  const { history, ...image } = await inspectImage(tag);
  const container = await docker('run', '--detach', '--network=none', '--name', name, tag);
  createdContainers.push(container);
  const observation = await waitForProbe(container);
  const { packages, runtime } = await inventory(container);

  await writeFile(join(outputDir, `${role}.history.txt`), history + '\n');
  await writeFile(
    join(outputDir, `${role}.packages.tsv`),
    'package\tversion\tarchitecture\n' + packages.join('\n') + '\n',
  );
  // 本教学服务只需 Node 运行，以下三个 Debian 包是检查规则的全部范围。
  const buildTools = new Set(['gcc', 'g++', 'make']);
  const buildToolMatches = packages.filter((entry) => buildTools.has(entry.split('	')[0]));
  return {
    ...image,
    ...observation,
    nodeVersion: runtime,
    debianPackageCount: packages.length,
    buildToolMatches,
  };
}

try {
  const baseline = await collect('baseline', 'Dockerfile.baseline');
  const optimized = await collect('optimized', 'Dockerfile');
  const evidencePath = join(outputDir, 'evidence.json');
  await writeFile(
    evidencePath,
    JSON.stringify({ baseline, optimized, scan: { state: 'not-run' } }, null, 2) + '\n',
  );
  console.log(`证据文件 ${evidencePath}`);
} catch (error) {
  console.error(`实验中断，已写出的文件在 ${outputDir}`);
  throw error;
} finally {
  for (const container of createdContainers.reverse()) {
    await docker('container', 'rm', '-f', container).catch((error) => {
      console.error(`清理容器 ${container} 失败：${error.message}`);
      process.exitCode = 1;
    });
  }
  for (const tag of createdImages.reverse()) {
    await docker('image', 'rm', tag).catch((error) => {
      console.error(`清理镜像 ${tag} 失败：${error.message}`);
      process.exitCode = 1;
    });
  }
}
