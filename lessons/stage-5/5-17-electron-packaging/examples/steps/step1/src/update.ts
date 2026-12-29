import type { Arch, Channel, Platform, ReleaseFile, ReleaseManifest } from './manifest.ts';
import { compareVersions } from './version.ts';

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

/** 这台设备落在 0 到 99 的哪一格 */
// TODO 第二步：同一台设备、同一个版本，永远落在同一格
export function bucketOf(installId: string, version: string): number {
  void [installId, version];
  return Math.random() * 100;
}

// TODO 第二步：挑对平台、架构和渠道，再决定这台设备现在能不能更新
export function decideUpdate(installed: InstalledApp, manifest: ReleaseManifest): UpdateDecision {
  const [file] = manifest.files;
  const { version, notes, rollout } = manifest;
  if (!file) return { status: 'incompatible' };
  if (compareVersions(version, installed.version) === 0) return { status: 'up-to-date' };
  if (bucketOf(installed.installId, version) >= rollout) return { status: 'not-in-rollout' };
  return { status: 'available', release: { version, notes, required: false, file } };
}
