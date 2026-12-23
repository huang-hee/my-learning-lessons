/** 把「断线续传」推演一遍：已经应用到 16，先来了 18 */

interface Piece {
  seq: number;
  text?: string;
  end?: true;
}
const stored: Piece[] = [
  { seq: 16, text: '住宿每晚' },
  { seq: 17, text: '最高 650 元。' },
  { seq: 18, end: true },
];

// #region trace
function trace(resumeFrom: 'applied' | 'received'): void {
  let applied = 16;
  let text = '住宿每晚';
  let status = '生成中';
  const row = (what: string, action: string) =>
    console.log(`  ${what} → ${action}｜游标 ${applied}｜${status}｜${text}`);

  row('连接断开前', '已应用 16');
  row('先到 18（结束）', '缺 17，先不应用');
  const from = resumeFrom === 'applied' ? applied : 18;
  const again = [stored[0]!, ...stored.filter((piece) => piece.seq > from)];
  console.log(`  重连，Last-Event-ID: ${from}（服务端把 16 也重发了一遍）`);
  for (const piece of again) {
    if (piece.seq <= applied) {
      row(`到 ${piece.seq}`, '重复，跳过');
      continue;
    }
    applied = piece.seq;
    text += piece.text ?? '';
    if (piece.end) status = '已完成';
    row(`到 ${piece.seq}`, '应用');
  }
  if (status !== '已完成')
    console.log('  服务端认为 18 已经给过，返回 204：页面永远停在「生成中」');
}

console.log('从最后「应用」的序号续传');
trace('applied');
console.log('从最后「收到」的序号续传');
trace('received');
// #endregion trace
