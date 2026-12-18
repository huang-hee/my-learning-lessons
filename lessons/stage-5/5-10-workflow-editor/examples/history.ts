import { edit, start } from '../solution/src/history.ts';
import { initial } from '../solution/src/workflow.ts';

// #region demo
const initialState = start(initial);
const drag = edit(initialState, { type: 'beginDrag' });
function moveTo(x: number) {
  return { type: 'positions', positions: new Map([['policy', { x, y: 72 }]]) } as const;
}
const preview = edit(edit(drag, moveTo(20)), moveTo(80));
const committed = edit(preview, { type: 'endDrag' });
const undone = edit(committed, { type: 'undo' });
const branch = edit(undone, moveTo(120));
for (const [label, state] of [
  ['拖动预览', preview],
  ['松手', committed],
  ['撤销', undone],
  ['撤销后另做编辑', branch],
] as const) {
  const x = state.present.nodes.find((node) => node.id === 'policy')?.position.x;
  console.log(`${label}：x=${x}，历史=${state.past.length}，可重做=${state.future.length}`);
}
// #endregion demo
