import { execFileSync } from 'node:child_process';
import { gatewayOptions, networkName, policyOptions, volumeName } from './options.ts';
import type { RunOptions } from './options.ts';

const tag = 'mll.lesson.run';

export function runArgs(run: string, options: RunOptions): string[] {
  const args = ['run', '-d', '--label', `${tag}=${run}`, '--name', options.name];
  if (options.network) args.push('--network', options.network);
  if (options.alias) args.push('--network-alias', options.alias);
  if (options.publish) {
    args.push('--publish', `${options.publish.host}::${options.publish.containerPort}`);
  }
  for (const [name, value] of Object.entries(options.environment ?? {})) {
    args.push('--env', `${name}=${value}`);
  }
  if (options.volume) {
    args.push(
      '--mount',
      `type=volume,src=${options.volume.name},dst=${options.volume.destination}`,
    );
  }
  return [...args, options.image];
}

type Kind = 'container' | 'network' | 'volume' | 'image';

function docker(...args: string[]): void {
  console.log(`$ docker ${args.join(' ')}`);
  execFileSync('docker', args, { stdio: 'inherit' });
}

function labelOf(kind: Kind, name: string): string | undefined {
  const field = kind === 'image' || kind === 'container' ? '.Config.Labels' : '.Labels';
  try {
    return execFileSync(
      'docker',
      [kind, 'inspect', '--format', `{{json (index ${field} "${tag}")}}`, name],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    ).trim();
  } catch (error) {
    if (error instanceof Error && 'status' in error && error.status === 1) return undefined;
    throw error;
  }
}

function start(run: string) {
  const gateway = gatewayOptions(run);
  const policy = policyOptions(run);
  const resources: [Kind, string][] = [
    ['container', gateway.name],
    ['container', policy.name],
    ['image', gateway.image],
    ['image', policy.image],
    ['network', networkName(run)],
    ['volume', volumeName(run)],
  ];
  for (const [kind, name] of resources) {
    if (labelOf(kind, name) !== undefined) throw new Error(`已存在 ${kind} ${name}，请用新标识。`);
  }

  const label = `${tag}=${run}`;
  docker('build', '--label', label, '-t', gateway.image, '-f', 'Dockerfile.gateway', '.');
  docker('build', '--label', label, '-t', policy.image, '-f', 'Dockerfile.policy', '.');
  docker('network', 'create', '--label', label, networkName(run));
  docker('volume', 'create', '--label', label, volumeName(run));
  docker(...runArgs(run, policy));
  docker(...runArgs(run, gateway));
}

function removeOwned(run: string, kind: Kind, name: string, ...flags: string[]) {
  const label = labelOf(kind, name);
  if (label === undefined) return;
  if (label !== JSON.stringify(run)) throw new Error(`资源 ${name} 的实验标签不匹配。`);
  docker(kind, 'rm', ...flags, name);
}

function assertOwned(run: string, kind: Kind, name: string) {
  if (labelOf(kind, name) !== JSON.stringify(run)) {
    throw new Error(`缺少本次实验的 ${kind} ${name}，请先运行 start。`);
  }
}

function main(command: string | undefined, run: string | undefined) {
  if (!run || !/^mll-b7-02-[a-f0-9]{12}$/.test(run)) {
    throw new Error('请使用课堂命令生成 mll-b7-02 开头的实验标识。');
  }

  execFileSync('docker', ['version', '--format', '{{.Server.Version}}'], { stdio: 'inherit' });
  const gateway = gatewayOptions(run);
  const policy = policyOptions(run);

  switch (command) {
    case 'start':
      start(run);
      break;
    case 'replace':
      assertOwned(run, 'image', policy.image);
      assertOwned(run, 'network', networkName(run));
      assertOwned(run, 'volume', volumeName(run));
      removeOwned(run, 'container', policy.name, '--force');
      docker(...runArgs(run, policy));
      break;
    case 'clean':
      removeOwned(run, 'container', gateway.name, '--force');
      removeOwned(run, 'container', policy.name, '--force');
      removeOwned(run, 'network', networkName(run));
      removeOwned(run, 'volume', volumeName(run));
      removeOwned(run, 'image', gateway.image);
      removeOwned(run, 'image', policy.image);
      break;
    default:
      throw new Error('请选择 start、replace 或 clean。');
  }
}

if (import.meta.main) {
  try {
    main(process.argv[2], process.argv[3]);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
