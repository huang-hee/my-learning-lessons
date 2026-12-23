import { BRIEF, FOLLOW_UP } from './brief.ts';
import { design } from './design.ts';
import type { Scale } from './schema.ts';
import {
  ACCESS,
  EVIDENCE,
  playAsk,
  playCrash,
  playDeadline,
  playRush,
  type Playback,
} from './world.ts';

function printEstimates(title: string, scale: Scale): void {
  const { estimates } = design;
  console.log(
    `  ${title}：高峰每秒 ${estimates.peakPerSecond(scale).toFixed(1)} 个，` +
      `同时处理 ${estimates.inFlight(scale).toFixed(0)} 个`,
  );
  console.log(
    `    每分钟 ${(estimates.tokensPerMinute(scale) / 10_000).toFixed(0)} 万 token，` +
      `向量 ${(estimates.indexBytes(scale) / 1e9).toFixed(1)} GB，` +
      `每天 ${estimates.costPerDay(scale).toFixed(0)} 元，` +
      `待办 ${estimates.todosPerDay(scale).toFixed(0)} 条`,
  );
}

function print(title: string, { log, problems }: Playback): void {
  console.log(`  ${title}`);
  for (const line of log) console.log(`    ${line}`);
  console.log(problems.length === 0 ? '    ✓ 没有遗留问题' : `    ✗ ${problems.join('；')}`);
}

console.log('第 1 幕　估算');
printEstimates('题面的规模', BRIEF);
printEstimates('追问：推广到集团', FOLLOW_UP);

console.log('\n第 2 幕　九个问题各走一遍');
for (const situation of [...ACCESS, ...EVIDENCE])
  print(situation.title, playAsk(design, situation));

console.log('\n第 3 幕　期限怎么分');
print('每一步都用到上限', playDeadline(design));

console.log('\n第 4 幕　在每一步之后重启');
for (let step = 0; step <= design.job.steps.length; step += 1) {
  print(step === 0 ? '没有重启' : `做完第 ${step} 步重启`, playCrash(design, step));
}

console.log('\n第 5 幕　从一个部门到和名额一样多的部门，各问 500 个');
print('每次都有一个小部门跟着问 1 个', playRush(design, BRIEF));
