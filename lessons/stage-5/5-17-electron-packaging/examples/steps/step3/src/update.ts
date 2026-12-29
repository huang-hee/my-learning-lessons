import { createHash } from 'node:crypto';
import type { Arch, Channel, Platform, ReleaseFile, ReleaseManifest } from './manifest.ts';
import { compareVersions } from './version.ts';

// #region types
export interface InstalledApp {
  version: string;
  platform: Platform;
  arch: Arch;
  channel: Channel;
  /** 第一次启动时随机生成，存在应用数据目录里 */
  installId: string;
}

export interface Release {
  version: string;
  notes: string;
  /** 现在的版本太旧，必须更新 */
  required: boolean;
  file: ReleaseFile;
}

export type UpdateDecision =
  | { status: 'incompatible' | 'up-to-date' | 'not-in-rollout' }
  | { status: 'available'; release: Release };
// #endregion types

// #region bucket
/** 同一台设备、同一个版本，永远落在同一个格子里。一共 100 格，从 0 数起 */
export function bucketOf(installId: string, version: string): number {
  const digest = createHash('sha256').update(`${installId}:${version}`).digest();
  return digest.readUInt32BE(0) % 100;
}
// #endregion bucket

// #region decide
export function decideUpdate(installed: InstalledApp, manifest: ReleaseManifest): UpdateDecision {
  const file = manifest.files.find(
    ({ platform, arch }) => platform === installed.platform && arch === installed.arch,
  );
  if (!file || manifest.channel !== installed.channel) return { status: 'incompatible' };

  const { version, notes, rollout, minimumVersion } = manifest;
  if (compareVersions(version, installed.version) <= 0) return { status: 'up-to-date' };

  const required = compareVersions(installed.version, minimumVersion) < 0;
  const selected = required || bucketOf(installed.installId, version) < rollout;
  // 停止放量时谁都不给，太旧的版本也一样：这次发布可能是坏的
  if (rollout === 0 || !selected) return { status: 'not-in-rollout' };
  return { status: 'available', release: { version, notes, required, file } };
}
// #endregion decide
