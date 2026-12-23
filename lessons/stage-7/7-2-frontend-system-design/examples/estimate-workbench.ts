/** 例题的估算：先写输入，再写公式，最后写它逼出的决定 */

// #region inputs
const piecesPerSecond = 80;
const replySeconds = 60;
const history = 500;
/** 一条长回答的标题、段落、列表和代码块加起来，按 40 个元素估 */
const elementsPerMessage = 40;
const windowMs = 50;

const piece = {
  seq: 1200,
  run_id: 'run_0f3c5a9d7b1e4a62',
  type: 'message.delta',
  at: '2026-01-05T08:00:00.000Z',
  data: { message_id: 'msg_4b7d2e8f1a6c4d90', delta: '住宿每晚' },
};
// #endregion inputs

// #region formulas
const frame = `id: ${piece.seq}\nevent: ${piece.type}\ndata: ${JSON.stringify(piece)}\n\n`;
const bytesPerPiece = Buffer.byteLength(frame);
const textBytes = Buffer.byteLength(piece.data.delta);

const events = piecesPerSecond * replySeconds;
const replayBytes = events * bytesPerPiece;
const commitsPerSecond = Math.min(piecesPerSecond, 1000 / windowMs);
const elements = history * elementsPerMessage;
// #endregion formulas

console.log(`一片 ${bytesPerPiece} 字节，其中文字 ${textBytes} 字节`);
console.log(`一条回答 ${events} 个事件，从头重放 ${(replayBytes / 1e6).toFixed(1)} MB`);
console.log(`平时每秒 ${((piecesPerSecond * bytesPerPiece) / 1024).toFixed(0)} KB`);
console.log(`逐片提交每秒 ${piecesPerSecond} 次，攒 ${windowMs} 毫秒每秒 ${commitsPerSecond} 次`);
console.log(`${history} 条历史全部渲染约 ${elements} 个元素`);
