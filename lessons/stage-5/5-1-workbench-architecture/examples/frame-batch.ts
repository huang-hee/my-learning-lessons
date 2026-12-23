/** 回答逐字到达时，来一片提交一次，和攒到下一帧再提交，各要渲染多少次 */

// region stream
const FRAME = 1000 / 60;
/** 2 秒里到达 600 片文字，每片 4 个字，网络把它们三片一组送到 */
const arrivals = Array.from({ length: 600 }, (_, index) => ({
  at: Math.floor(index / 3) * 10,
  text: '差旅标准',
}));
// endregion stream

// region strategies
/** 每次提交都要把已有的全文重新解析一遍，工作量按解析过的字数算 */
function eachPiece(): { commits: number; parsed: number } {
  let text = '';
  let parsed = 0;
  for (const piece of arrivals) {
    text += piece.text;
    parsed += text.length;
  }
  return { commits: arrivals.length, parsed };
}

function eachFrame(): { commits: number; parsed: number } {
  let text = '';
  let parsed = 0;
  let commits = 0;
  for (const [index, piece] of arrivals.entries()) {
    text += piece.text;
    const frame = Math.floor(piece.at / FRAME);
    const next = arrivals[index + 1];
    // 这一帧里还有文字要来，先攒着
    if (next && Math.floor(next.at / FRAME) === frame) continue;
    commits++;
    parsed += text.length;
  }
  return { commits, parsed };
}
// endregion strategies

for (const [name, { commits, parsed }] of [
  ['来一片提交一次', eachPiece()],
  ['每帧提交一次', eachFrame()],
] as const) {
  console.log(`${name}：渲染 ${commits} 次，累计解析 ${Math.round(parsed / 1000)} 千字`);
}
