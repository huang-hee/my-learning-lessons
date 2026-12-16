// pnpm lesson demo 0.5 运行这个脚本：把 pipeline.ts 描述的链路打印成表，再生成 Mermaid 时序图的文本
import { pipeline } from './pipeline.ts';
import { CARRIES, NODES, type Hop, type NodeId } from './vocabulary.ts';

/** 终端里汉字占两格，按显示宽度补空格，表格才对得齐 */
function width(text: string): number {
  let total = 0;
  for (const char of text) total += char.codePointAt(0)! > 0x2e80 ? 2 : 1;
  return total;
}
function pad(text: string, size: number): string {
  return text + ' '.repeat(Math.max(0, size - width(text)));
}

function describe(hop: Hop): string {
  const what = hop.carries === 'event' ? `事件 ${hop.event}` : CARRIES[hop.carries];
  return hop.note === undefined ? what : `${what}（${hop.note}）`;
}

// region table
console.log(`第一幕：链路上的 ${pipeline.length} 次传递，按发生的先后`);
const fromWidth = Math.max(...pipeline.map((hop) => width(NODES[hop.from])));
const toWidth = Math.max(...pipeline.map((hop) => width(NODES[hop.to])));
pipeline.forEach((hop, index) => {
  const number = String(index + 1).padStart(2);
  console.log(
    `  ${number}  ${pad(NODES[hop.from], fromWidth)} → ${pad(NODES[hop.to], toWidth)}  ${describe(hop)}`,
  );
});
// endregion table

// region mermaid
console.log('\n第二幕：Mermaid 时序图，粘贴到 https://mermaid.live 可以看到图');
// Mermaid 的参与者名不能带连字符，换成下划线
const id = (node: NodeId) => node.replace(/-/g, '_');
const used = [...new Set(pipeline.flatMap((hop) => [hop.from, hop.to]))];
const lines = [
  'sequenceDiagram',
  ...used.map((node) => `  participant ${id(node)} as ${NODES[node]}`),
];
for (const hop of pipeline) {
  // 分号会被 Mermaid 当成语句结束，换成全角
  lines.push(`  ${id(hop.from)}->>${id(hop.to)}: ${describe(hop).replace(/;/g, '；')}`);
}
console.log(lines.join('\n'));
// endregion mermaid
