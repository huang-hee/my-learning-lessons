import { formatOffset } from '../solution/src/format.ts';
import { realOffset } from '../solution/src/normalizeReplay.ts';
import { append, emptyReplay, frameAt } from '../solution/src/projectReplay.ts';
import { recordings } from '../solution/src/recordings.ts';

function show(id: string, positions: readonly number[]): void {
  const recording = recordings.find((item) => item.id === id)!;
  const replay = append(emptyReplay(id), recording.events);
  for (const playMs of positions) {
    const { run, count } = frameAt(replay, playMs);
    const real = formatOffset(realOffset(replay.entries, playMs));
    const tools = run.tools.map((tool) => `${tool.name}=${tool.status}`).join(' ');
    console.log(`   ${playMs} ms（${real}） 第 ${count} 条 任务 ${run.status} ${tools}`.trimEnd());
  }
}

// region inspect
console.log('① 拖到末尾再拖回来');
show('run_travel_recorded', [3500, 7499, 7500, 9500, 3500]);
console.log('② 取消之后又收到完成');
show('run_travel_cancelled', [2300, 2640]);
console.log('③ 等了两小时才确认');
show('run_overnight', [1000, 2500, 4000, 5050]);
console.log('④ 录制缺第 4 条');
show('run_lost', [900, 1600, 2000]);
// endregion inspect
