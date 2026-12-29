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

/**
 * 更新源返回 {"payload":"…","signature":"…"}。payload 是清单的原文，签名算在原文的字节上。
 */
// TODO 第二步：先核对签名，再解析 payload，逐项检查字段
export function readManifest(body: string, publicKey: string): ReleaseManifest {
  void publicKey;
  const { payload } = JSON.parse(body) as { payload: string };
  return JSON.parse(payload) as ReleaseManifest;
}
