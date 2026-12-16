// pnpm lesson demo 0.2 运行这个脚本：把 env.ts 里填的版本和本机实际运行命令的结果对照
import { env } from './env.ts';
import { probe, versionOf, type Tool } from './probe.ts';

const LABELS: Record<Tool, string> = {
  node: 'Node.js',
  pnpm: 'pnpm',
  git: 'Git',
  python: 'Python',
  uv: 'uv',
};
/** Python 和 uv 第 3 阶段才用到，没装不算问题 */
const LATER: readonly Tool[] = ['python', 'uv'];

console.log('第一幕：你填的版本和本机实际的版本');
for (const tool of Object.keys(LABELS) as Tool[]) {
  const filled = env[tool];
  const actual = probe(tool);
  const shown = filled === null ? 'null' : JSON.stringify(filled);
  let verdict: string;
  if (filled === null) {
    verdict =
      actual === null ? '· 还没装，第 3 阶段之前装好' : `· 本机已经有 ${actual.version}，可以填上`;
  } else if (actual === null) {
    verdict = '✗ 本机没有找到这个命令';
  } else {
    verdict =
      versionOf(filled) === actual.version ? '✓ 一致' : `✗ 不一致，本机是 ${actual.version}`;
  }
  console.log(`  ${LABELS[tool].padEnd(8)}${verdict}，填的是 ${shown}`);
}

console.log('\n第二幕：实际运行的命令和输出');
for (const tool of Object.keys(LABELS) as Tool[]) {
  const actual = probe(tool);
  const note = LATER.includes(tool) ? '（第 3 阶段才用到）' : '';
  console.log(
    actual === null
      ? `  ${LABELS[tool]}：没有找到${note}`
      : `  $ ${actual.command}\n    ${actual.output}${note}`,
  );
}
