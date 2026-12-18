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
  };
}
