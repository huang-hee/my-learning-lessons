// 录一段操作的 CPU 采样，列出谁占了主线程。和性能面板里的「自下而上」是同一种数据。
//   node dev/profile.ts [stream|typing] [代码目录]
import { SourceMap, type SourceMapPayload } from 'node:module';
import { resolve } from 'node:path';
import { openBrowser } from '../../5-8-react-flow-basics/dev/browser.ts';
import { openPage, stream, typing } from './scenarios.ts';
import { serve } from './variants.ts';

type Node = {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number };
  children?: number[];
};
type Profile = { nodes: Node[]; samples: number[]; timeDeltas: number[] };

const name = process.argv[2] === 'stream' ? 'stream' : 'typing';
const root = resolve(process.argv[3] ?? `${import.meta.dirname}/../starter`);

// 不压缩，函数名才看得懂。只用来找原因，不拿它的耗时当结论
const server = await serve(root, { minify: false });
const browser = await openBrowser();
const page = await openPage(browser, server.url, { cpu: 1, slowNetwork: false });
await page.send('Profiler.enable');
await page.send('Profiler.setSamplingInterval', { interval: 200 });
await page.send('Profiler.start');
await (name === 'stream' ? stream : typing)(page);
const { profile } = await page.send<{ profile: Profile }>('Profiler.stop', {}, 60_000);
await browser.close();
await server.close();

// region self
const byId = new Map(profile.nodes.map((node) => [node.id, node]));
/** 每个节点自己执行了多久，不含它调用的函数 */
const self = new Map<number, number>();
profile.samples.forEach((id, index) => {
  self.set(id, (self.get(id) ?? 0) + profile.timeDeltas[index]! / 1000);
});
// endregion self
const idle = new Set(['(idle)', '(root)', '(program)']);

const maps = new Map(
  [...server.maps].map(([path, text]) => [
    path,
    new SourceMap(JSON.parse(text) as SourceMapPayload),
  ]),
);
/** 函数在源码里的位置 */
function sourceOf({ callFrame: { url, lineNumber, columnNumber } }: Node): string {
  const entry = url && maps.get(new URL(url).pathname)?.findEntry(lineNumber, columnNumber);
  if (!entry || !('originalSource' in entry)) return '';
  const file = entry.originalSource.replace(/^.*node_modules\//, '').replace(/^.*\/src\//, 'src/');
  return `${file}:${entry.originalLine + 1}`;
}
const nameOf = (node: Node) =>
  `${node.callFrame.functionName || '(匿名函数)'}  ${sourceOf(node)}`.trimEnd();

// region total
/** 连同它调用的函数一共多久 */
const total = (node: Node): number =>
  (self.get(node.id) ?? 0) +
  (node.children ?? []).reduce((sum, id) => sum + total(byId.get(id)!), 0);
// endregion total

const sums = new Map<string, number>();
for (const [id, time] of self) {
  const node = byId.get(id)!;
  if (!idle.has(nameOf(node))) sums.set(nameOf(node), (sums.get(nameOf(node)) ?? 0) + time);
}
const busy = [...sums.values()].reduce((sum, time) => sum + time, 0);
console.log(`主线程执行脚本 ${busy.toFixed(0)} ms，自身时间最多的函数：`);
for (const [name, time] of [...sums].sort((a, b) => b[1] - a[1]).slice(0, 6)) {
  console.log(
    `  ${((time / busy) * 100).toFixed(0).padStart(3)}%  ${time.toFixed(0).padStart(5)} ms  ${name}`,
  );
}

console.log('\n每次都走用时最多的那一支：');
let node: Node | undefined = byId.get(profile.nodes[0]!.id);
let hidden = 0;
while (node) {
  const next: Node | undefined = (node.children ?? [])
    .map((id) => byId.get(id)!)
    .filter((child) => !idle.has(nameOf(child)))
    .sort((left, right) => total(right) - total(left))[0];
  node = next && total(next) > busy * 0.2 ? next : undefined;
  if (!node) break;
  if (/^(react|scheduler)/.test(sourceOf(node))) {
    hidden += 1;
    continue;
  }
  if (hidden > 0) console.log(`           React 内部 ${hidden} 层`);
  hidden = 0;
  console.log(`  ${total(node).toFixed(0).padStart(5)} ms  ${nameOf(node)}`);
}
