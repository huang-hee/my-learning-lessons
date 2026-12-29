// #region imports
import { verify } from 'node:crypto';
import { UpdateError } from './update-error.ts';
import { compareVersions, parseVersion } from './version.ts';
// #endregion imports

// #region types
export type Platform = 'darwin' | 'win32' | 'linux';
export type Arch = 'arm64' | 'x64';
export type Channel = 'stable' | 'beta';

/** 一个平台、一种架构的安装包 */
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
  /** 比它旧的版本必须更新 */
  minimumVersion: string;
  /** 放量百分比，0 是停止 */
  rollout: number;
  notes: string;
  files: ReleaseFile[];
}
// #endregion types

// #region read
/**
 * 更新源返回 {"payload":"…","signature":"…"}。payload 是清单的原文，签名算在原文的字节上。
 * 先核对签名，再解析 payload。
 */
export function readManifest(body: string, publicKey: string): ReleaseManifest {
  const envelope = parseObject(body);
  const { payload, signature } = envelope;
  if (typeof payload !== 'string' || typeof signature !== 'string') {
    throw new UpdateError('bad_manifest');
  }
  if (!verify(null, Buffer.from(payload), publicKey, Buffer.from(signature, 'base64'))) {
    throw new UpdateError('untrusted');
  }
  const manifest = parseObject(payload);
  if (!isManifest(manifest)) throw new UpdateError('bad_manifest');
  return manifest;
}

function parseObject(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new UpdateError('bad_manifest', { cause });
  }
  if (typeof value !== 'object' || value === null) throw new UpdateError('bad_manifest');
  return value as Record<string, unknown>;
}
// #endregion read

// #region shape
function isManifest(value: unknown): value is ReleaseManifest {
  const manifest = value as Partial<ReleaseManifest>;
  return (
    parseVersion(manifest.version) !== null &&
    parseVersion(manifest.minimumVersion) !== null &&
    compareVersions(manifest.minimumVersion!, manifest.version!) <= 0 &&
    ['stable', 'beta'].includes(manifest.channel!) &&
    Number.isInteger(manifest.rollout) &&
    manifest.rollout! >= 0 &&
    manifest.rollout! <= 100 &&
    typeof manifest.notes === 'string' &&
    Array.isArray(manifest.files) &&
    manifest.files.every(isReleaseFile)
  );
}

function isReleaseFile(value: unknown): value is ReleaseFile {
  if (typeof value !== 'object' || value === null) return false;
  const file = value as Partial<ReleaseFile>;
  return (
    ['darwin', 'win32', 'linux'].includes(file.platform!) &&
    ['arm64', 'x64'].includes(file.arch!) &&
    typeof file.url === 'string' &&
    URL.canParse(file.url) &&
    Number.isSafeInteger(file.size) &&
    file.size! > 0 &&
    typeof file.sha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(file.sha256)
  );
}
// #endregion shape
