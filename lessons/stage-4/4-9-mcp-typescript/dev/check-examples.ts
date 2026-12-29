// 自检：课文里的每个示例都能跑完，输出和课文贴的一致。不属于判题。
// 课文里的输出块在标题中写明来自哪个脚本，节选的行要按顺序出现，标题带「取决于机器」的不比较数字。
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const lesson = join(import.meta.dirname, '..');
const repo = join(lesson, '../../..');
const page = readFileSync(join(repo, 'site/docs/stage-4/4-9-mcp-typescript/index.mdx'), 'utf8');
// 要连 4.8 的服务，由 4.8 的脚本启动，这里不跑
const needsPython = 'examples/remote.ts';

const scripts = readdirSync(join(lesson, 'examples'))
  .filter((name) => name.endsWith('.ts'))
  .map((name) => `examples/${name}`);
const outputs = new Map(
  scripts
    .filter((name) => name !== needsPython)
    .map((name) => [
      name,
      execFileSync(process.execPath, [name], { cwd: lesson, encoding: 'utf8', timeout: 60_000 }),
    ]),
);

const lines = (text: string) => text.split('\n').filter((line) => line.trim() !== '');

function difference(shown: string, printed: string, title: string): string | undefined {
  const same = title.includes('取决于机器')
    ? (text: string) => text.replaceAll(/\d+/g, '0')
    : (text: string) => text;
  const expected = lines(same(shown));
  const actual = lines(same(printed));
  if (!title.includes('节选') && expected.length !== actual.length) {
    return `课文有 ${expected.length} 行，实际输出 ${actual.length} 行`;
  }
  let from = 0;
  for (const line of expected) {
    const found = actual.indexOf(line, from);
    if (found === -1) return `实际输出里按顺序找不到：${line}`;
    from = found + 1;
  }
  return undefined;
}

const problems: string[] = [];
let checked = 0;
for (const [, title = '', shown = ''] of page.matchAll(
  /^```text title="运行输出（([^"]*)）"\n([\s\S]*?)^```$/gm,
)) {
  if (title.includes('demo') || title.includes(needsPython)) continue;
  const script = [...outputs.keys()].find((name) => title.includes(name));
  const problem =
    script === undefined
      ? '没有写明来自哪个示例'
      : difference(shown, outputs.get(script) ?? '', title);
  if (problem !== undefined) problems.push(`输出块「${title}」：${problem}`);
  checked++;
}
for (const name of scripts) {
  if (!page.includes(name)) problems.push(`${name} 没有在课文里出现`);
}
if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`${outputs.size} 个示例都跑完了，${checked} 段输出和课文一致。`);
}
