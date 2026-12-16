// 「动手写」第 1 步改完时的样子。快照要在任何机器上都能判题，所以用 probe 读取；
// 你在 env.ts 里直接写终端输出的字符串，效果一样，比如 node: 'v24.22.2'。
import { probe, type ToolVersions } from './probe.ts';

// region env
export const env: ToolVersions = {
  node: probe('node')?.output ?? '',
  pnpm: probe('pnpm')?.output ?? '',
  git: probe('git')?.output ?? '',
  python: '',
  uv: '',
};
// endregion env
