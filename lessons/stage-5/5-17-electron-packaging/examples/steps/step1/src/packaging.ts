import type { Options } from '@electron/packager';

export interface PackageInput {
  stage: string;
  output: string;
  cache: string;
  arch: 'arm64' | 'x64';
  electronVersion: string;
}

export function packageOptions(input: PackageInput): Options {
  return {
    dir: input.stage,
    out: input.output,
    platform: 'darwin',
    arch: input.arch,
    electronVersion: input.electronVersion,
    download: { cacheRoot: input.cache },
    name: 'TravelPolicyDesk',
    appBundleId: 'dev.mll.travel-policy-desk',
    asar: true,
  };
}
