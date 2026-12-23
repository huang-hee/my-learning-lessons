import { BRIEF, FOLLOW_UP } from './brief.ts';
import { design } from './design.ts';
import type { Scale } from './schema.ts';
import { CONFLICTS, LOST_REPLIES, playRun, playSave, RUNS, type Playback } from './world.ts';

const mb = (bytes: number): string => `${(bytes / 1_000_000).toFixed(2)} MB`;

function printEstimates(title: string, scale: Scale): void {
  const { estimates } = design;
  console.log(`  ${title}`);
  console.log(`    一张图 ${mb(estimates.archiveBytes(scale))}`);
  console.log(`    每次都存整张图，服务端每秒收 ${mb(estimates.fullSaveBytesPerSecond(scale))}`);
  console.log(`    撤销历史 ${mb(estimates.sharedHistoryBytes(scale))}`);
  console.log(`    断线后补 ${estimates.replayEvents(scale)} 条事件`);
}

function print(title: string, { log, problems }: Playback): void {
  console.log(`  ${title}`);
  for (const line of log) console.log(`    ${line}`);
  console.log(problems.length === 0 ? '    ✓ 没有遗留问题' : `    ✗ ${problems.join('；')}`);
}

console.log('第 1 幕　估算');
printEstimates('题面的规模', BRIEF);
printEstimates('追问：图大十倍、人多五倍', FOLLOW_UP);

console.log('\n第 2 幕　保存时同事已经存过');
for (const situation of CONFLICTS) {
  print(situation.title, playSave(design.recovery.conflict, situation));
}

console.log('\n第 3 幕　保存没有收到响应');
for (const situation of LOST_REPLIES) {
  print(situation.title, playSave(design.recovery.lostReply, situation));
}

console.log('\n第 4 幕　运行事件');
for (const situation of RUNS) print(situation.title, playRun(design.runView, situation));
