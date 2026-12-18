import { normalizeReplay } from '../solution/src/normalizeReplay.ts';
import { projectReplay } from '../solution/src/projectReplay.ts';
import { recordingEvents, recordings } from '../solution/src/recordings.ts';

// #region inspect
const timeline = normalizeReplay(recordingEvents, recordings[0].id);
for (const position of [3500, 7499, 7500, 9500, 3500]) {
  const frame = projectReplay(timeline, position);
  const result = frame.tools.get('call_note')?.result?.note_id ?? '未记录';
  console.log(`${position} ms | ${frame.status} | ${frame.visible.length} 条 | ${result}`);
}
// #endregion inspect
