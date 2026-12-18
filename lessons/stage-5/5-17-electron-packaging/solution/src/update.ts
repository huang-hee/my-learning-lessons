export interface InstalledApp {
  version: string;
  platform: string;
  arch: string;
  channel: 'stable' | 'beta';
}

export type UpdateDecision =
  { status: 'invalid' | 'incompatible' | 'up-to-date' } | { status: 'available'; version: string };

function versionParts(value: unknown): number[] | null {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(value)) {
    return null;
  }
  return value.split('.').map(Number);
}

function isNewer(candidate: number[], installed: number[]): boolean {
  for (const [index, part] of candidate.entries()) {
    const current = installed[index];
    if (current !== undefined && part !== current) return part > current;
  }
  return false;
}

export function decideUpdate(installed: InstalledApp, value: unknown): UpdateDecision {
  if (value === null || typeof value !== 'object') return { status: 'invalid' };

  const { version, platform, arch, channel } = value as Record<string, unknown>;
  const candidate = versionParts(version);
  const local = versionParts(installed.version);
  if (
    typeof version !== 'string' ||
    !candidate ||
    !local ||
    (platform !== 'darwin' && platform !== 'win32' && platform !== 'linux') ||
    (arch !== 'arm64' && arch !== 'x64') ||
    (channel !== 'stable' && channel !== 'beta')
  ) {
    return { status: 'invalid' };
  }
  if (platform !== installed.platform || arch !== installed.arch || channel !== installed.channel) {
    return { status: 'incompatible' };
  }
  if (!isNewer(candidate, local)) return { status: 'up-to-date' };
  return { status: 'available', version };
}
