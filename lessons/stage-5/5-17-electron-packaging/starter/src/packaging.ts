import type { Options } from '@electron/packager';

export interface PackageInput {
  /** 只放要交给用户的文件 */
  stage: string;
  output: string;
  /** 放着 Electron 压缩包的目录，脚本已经核对过摘要 */
  electronZipDir: string;
  arch: 'arm64' | 'x64';
  electronVersion: string;
  /** 签名用的环境变量，通常就是 process.env */
  env: Record<string, string | undefined>;
}

// TODO 第一步：补齐运行时、归档、应用标识、协议和签名
export function packageOptions(input: PackageInput): Options {
  return { dir: input.stage, out: input.output };
}
