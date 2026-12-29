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

// #region options
export function packageOptions(input: PackageInput): Options {
  return {
    dir: input.stage,
    out: input.output,
    electronZipDir: input.electronZipDir,
    electronVersion: input.electronVersion,
    platform: 'darwin',
    arch: input.arch,
    name: 'TravelPolicyDesk',
    appBundleId: 'dev.mll.travel-policy-desk',
    asar: true,
    protocols: [{ name: '差旅制度链接', schemes: ['mll-workbench'] }],
    ...signing(input.env),
  };
}
// #endregion options

// #region signing
function signing(env: PackageInput['env']): Pick<Options, 'osxSign' | 'osxNotarize'> {
  const identity = env['MAC_SIGN_IDENTITY'];
  const keychainProfile = env['MAC_NOTARY_PROFILE'];
  if (!identity && !keychainProfile) return { osxSign: practiceSignature };
  if (!identity || !keychainProfile) {
    throw new Error('正式发布要同时设置 MAC_SIGN_IDENTITY 和 MAC_NOTARY_PROFILE');
  }
  return { osxSign: { identity, continueOnError: false }, osxNotarize: { keychainProfile } };
}

/** 练习用的临时签名：能查出包有没有被改过，说不出是谁签的 */
const practiceSignature: Options['osxSign'] = {
  identity: '-',
  identityValidation: false,
  continueOnError: false,
  // 强化运行时要求主程序和框架来自同一个团队，临时签名没有团队，开着就打不开
  optionsForFile: () => ({ hardenedRuntime: false }),
};
// #endregion signing
