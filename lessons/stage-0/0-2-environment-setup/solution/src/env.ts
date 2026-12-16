// 参考答案用脚本读取版本，在任何机器上都和本机一致；你照着终端输出手填就行。
import { probeAll, type ToolVersions } from './probe.ts';

// region env
export const env: ToolVersions = probeAll();
// endregion env
