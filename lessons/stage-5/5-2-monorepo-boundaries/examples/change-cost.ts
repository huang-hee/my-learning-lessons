/** 同样八次改动，两种拆包办法各要动几个包、发几个版本 */

// region changes
/** 每次改动碰到的文件，写成「领域/文件类型」 */
const changes: Record<string, string[]> = {
  审批理由改成必填: ['approval/component', 'approval/hook', 'approval/type'],
  时间线显示重试次数: ['run/component', 'run/util', 'run/type'],
  审批按钮防连点: ['approval/component', 'approval/hook'],
  画布支持框选: ['flow/component', 'flow/hook'],
  时间线按耗时着色: ['run/component', 'run/util'],
  金额统一显示两位小数: ['shared/util'],
  画布节点加备注: ['flow/component', 'flow/type'],
  会话列表加搜索: ['session/component', 'session/hook'],
};
// endregion changes

// region count
/** 按 / 前一段分包，或按后一段分包 */
function touched(files: readonly string[], part: 0 | 1): Set<string> {
  return new Set(files.map((file) => file.split('/')[part]!));
}

for (const [name, part] of [
  ['按文件类型拆（component、hook、util、type）', 1],
  ['按变化原因拆（approval、run、flow……）', 0],
] as const) {
  const counts = Object.values(changes).map((files) => touched(files, part).size);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const single = counts.filter((count) => count === 1).length;
  console.log(`${name}：一共要动 ${total} 个包，${single} 次改动只动一个包`);
}
// endregion count
