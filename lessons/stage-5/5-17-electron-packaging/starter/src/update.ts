export interface InstalledApp {
  version: string;
  platform: string;
  arch: string;
  channel: 'stable' | 'beta';
}

export type UpdateDecision =
  { status: 'invalid' | 'incompatible' | 'up-to-date' } | { status: 'available'; version: string };

export function decideUpdate(installed: InstalledApp, value: unknown): UpdateDecision {
  void installed;
  void value;
  return { status: 'up-to-date' };
}
