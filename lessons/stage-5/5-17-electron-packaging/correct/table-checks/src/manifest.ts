import { createPublicKey, verify } from 'node:crypto';
import { UpdateError } from './update-error.ts';
import { compareVersions, parseVersion } from './version.ts';

export type Platform = 'darwin' | 'win32' | 'linux';
export type Arch = 'arm64' | 'x64';
export type Channel = 'stable' | 'beta';

export interface ReleaseFile {
  platform: Platform;
  arch: Arch;
  url: string;
  size: number;
  sha256: string;
}

export interface ReleaseManifest {
  version: string;
  channel: Channel;
  minimumVersion: string;
  rollout: number;
  notes: string;
  files: ReleaseFile[];
}

type Checks = Record<string, (value: unknown) => boolean>;
const oneOf = (names: string[]) => (value: unknown) => names.includes(value as string);
const matches = (pattern: RegExp) => (value: unknown) =>
  typeof value === 'string' && pattern.test(value);

/** 每个字段一条规则，逐条过 */
const fileChecks: Checks = {
  platform: oneOf(['darwin', 'win32', 'linux']),
  arch: oneOf(['arm64', 'x64']),
  url: matches(/^https?:\/\/\S+$/),
  size: (value) => Number.isSafeInteger(value) && Number(value) > 0,
  sha256: matches(/^[0-9a-f]{64}$/),
};
const manifestChecks: Checks = {
  version: (value) => parseVersion(value) !== null,
  minimumVersion: (value) => parseVersion(value) !== null,
  channel: oneOf(['stable', 'beta']),
  rollout: (value) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 100,
  notes: matches(/^[^]*$/),
  files: (value) => Array.isArray(value) && value.every((file) => passes(file, fileChecks)),
};

function passes(value: unknown, checks: Checks) {
  const record = Object(value) as Record<string, unknown>;
  return Object.entries(checks).every(([name, check]) => check(record[name]));
}

export function readManifest(body: string, publicKey: string): ReleaseManifest {
  try {
    const { payload, signature } = JSON.parse(body) as Record<string, string>;
    const key = createPublicKey(publicKey);
    if (!verify(null, Buffer.from(payload!, 'utf8'), key, Buffer.from(signature!, 'base64'))) {
      throw new UpdateError('untrusted');
    }
    const manifest = JSON.parse(payload!) as ReleaseManifest;
    if (!passes(manifest, manifestChecks)) throw new UpdateError('bad_manifest');
    if (compareVersions(manifest.minimumVersion, manifest.version) > 0) {
      throw new UpdateError('bad_manifest');
    }
    return manifest;
  } catch (cause) {
    if (cause instanceof UpdateError) throw cause;
    throw new UpdateError('bad_manifest', { cause });
  }
}
