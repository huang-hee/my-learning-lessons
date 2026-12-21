import { AgentProjects } from './index.ts';
import type { AgentConfig, AgentSnapshot } from './config.ts';

const TRAVEL = 'qingchuan-travel';
const OVERSEAS = 'haijia-center';
const NAME = '差旅核对助手';
const FIRST: AgentConfig = {
  instructions: '核对差旅费用，按城市列出超出标准的金额。',
  tools: ['calculator'],
};
const SECOND: AgentConfig = {
  instructions: '核对差旅费用，按城市汇总超标金额，整理需复核的异常。',
  tools: ['calculator', 'save_note'],
};
const TOOL_LABEL = { calculator: '计算器', save_note: '保存笔记', slow_task: '慢任务' };

function configuration(config: AgentConfig): string {
  return `${config.instructions} | ${config.tools.map((tool) => TOOL_LABEL[tool]).join('、')}`;
}

function demonstrate(): void {
  const service = new AgentProjects();
  console.log('第 1 幕　每个工作区有独立项目');
  const project = service.createProject(TRAVEL, NAME, FIRST);
  console.log(`晴川商旅／差旅复核：${service.listProjects(TRAVEL).length} 个项目`);
  console.log(`海岬商贸／运营中心：${service.listProjects(OVERSEAS).length} 个项目`);

  console.log('\n第 2 幕　编辑草稿与发布版本');
  const first = service.publish(TRAVEL, project.id);
  if (!first) {
    console.log('发布功能尚未完成。');
    return;
  }
  const run1 = service.acceptRun(TRAVEL, project.id, '核对第一批');
  const edited = service.saveDraft(TRAVEL, project.id, SECOND);
  console.log(`保存草稿后仍生效：v${edited?.activeVersion}`);
  const second = service.publish(TRAVEL, project.id);
  if (!second) return;
  for (const version of second.versions) {
    console.log(`v${version.version}：${configuration(version)}`);
  }
  const run2 = service.acceptRun(TRAVEL, project.id, '核对第二批');

  console.log('\n第 3 幕　回退后执行，三条运行各有快照');
  const restored = service.rollback(TRAVEL, project.id, 1);
  const run3 = service.acceptRun(TRAVEL, project.id, '核对第三批');
  if (!restored || !run1 || !run2 || !run3) {
    console.log('回退或运行受理功能尚未完成。');
    return;
  }
  console.log(
    `生效：v${restored.activeVersion}，历史版本：${restored.versions.map(({ version }) => `v${version}`).join('、')}`,
  );
  console.log(`回退后的草稿：${configuration(restored.draft)}`);
  const simulate = (input: string, snapshot: AgentSnapshot) =>
    `${input} → v${snapshot.version}：${configuration(snapshot)}`;
  for (const run of [run1, run2, run3]) {
    console.log(service.executeRun(TRAVEL, run.id, simulate));
  }
}

demonstrate();
