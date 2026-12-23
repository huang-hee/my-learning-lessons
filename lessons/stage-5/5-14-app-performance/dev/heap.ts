// 看过几次运行之后，内存里还留着几份状态，是谁拿着它们。
//   node dev/heap.ts [代码目录] [看几次]
import { resolve } from 'node:path';
import { openBrowser } from '../../5-8-react-flow-basics/dev/browser.ts';
import { heapMegabytes, openPage, visitRuns } from './scenarios.ts';
import { serve } from './variants.ts';

const root = resolve(process.argv[2] ?? `${import.meta.dirname}/../starter`);
const times = Number(process.argv[3] ?? 10);

const server = await serve(root, { minify: false });
const browser = await openBrowser();
const page = await openPage(browser, server.url, { cpu: 1, slowNetwork: false });

type Snapshot = {
  snapshot: {
    meta: {
      node_fields: string[];
      node_types: [string[]];
      edge_fields: string[];
      edge_types: [string[]];
    };
  };
  nodes: number[];
  edges: number[];
  strings: string[];
};

async function takeSnapshot(): Promise<Snapshot> {
  await page.send('HeapProfiler.collectGarbage', {}, 60_000);
  let text = '';
  const off = browser.on(({ method, params, sessionId }) => {
    if (method === 'HeapProfiler.addHeapSnapshotChunk' && sessionId === page.sessionId)
      text += params['chunk'] as string;
  });
  await page.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false }, 120_000);
  off();
  return JSON.parse(text) as Snapshot;
}

/** 找出含有这几个属性的对象，和从全局到它的一条最短引用链 */
function find({ snapshot: { meta }, nodes, edges, strings }: Snapshot, properties: string[]) {
  const N = meta.node_fields.length;
  const E = meta.edge_fields.length;
  const field = (name: string) => meta.node_fields.indexOf(name);
  const edgeField = (name: string) => meta.edge_fields.indexOf(name);
  const edgeTypes = meta.edge_types[0];
  const count = nodes.length / N;
  const firstEdge = new Uint32Array(count + 1);
  for (let index = 0; index < count; index += 1)
    firstEdge[index + 1] = firstEdge[index]! + nodes[index * N + field('edge_count')]!;
  const edgesOf = (index: number) =>
    Array.from({ length: firstEdge[index + 1]! - firstEdge[index]! }, (_, offset) => {
      const at = (firstEdge[index]! + offset) * E;
      const type = edgeTypes[edges[at + edgeField('type')]!]!;
      const key = edges[at + edgeField('name_or_index')]!;
      return {
        type,
        name: type === 'element' || type === 'hidden' ? `[${key}]` : strings[key]!,
        to: edges[at + edgeField('to_node')]! / N,
      };
    });
  const nameOf = (index: number) => strings[nodes[index * N + field('name')]!]!;

  // 从根出发广度优先；弱引用不算「拿着」
  const from = new Map<number, { parent: number; name: string }>([[0, { parent: -1, name: '' }]]);
  const queue = [0];
  const found: number[] = [];
  for (let head = 0; head < queue.length; head += 1) {
    const index = queue[head]!;
    const out = edgesOf(index);
    const names = new Set(out.filter((edge) => edge.type === 'property').map((edge) => edge.name));
    if (properties.every((name) => names.has(name))) found.push(index);
    for (const edge of out) {
      if (edge.type === 'weak' || from.has(edge.to)) continue;
      from.set(edge.to, { parent: index, name: edge.name });
      queue.push(edge.to);
    }
  }
  /** 顺着属性名往下走一层 */
  const property = (index: number, name: string) =>
    edgesOf(index).find((edge) => edge.type === 'property' && edge.name === name)?.to;
  const runs = new Set(
    found.flatMap((index) => {
      const id = property(property(index, 'run')!, 'runId');
      return id === undefined ? [] : [nameOf(id)];
    }),
  );
  const chain = (index: number) => {
    const links: string[] = [];
    for (let at = index; at > 0; at = from.get(at)!.parent)
      links.push(describe(from.get(at)!.name, nameOf(at)));
    return links.reverse().filter(Boolean);
  };
  return { runs, last: found.at(-1)!, chain };
}

/** 一环写成一行；引擎内部的环节略去 */
function describe(name: string, value: string): string {
  if (name === 'context') return '';
  if (name === 'table') return '';
  return `${name}（${/^(Object|Map|Set|Array)$/.test(value) ? value : value === name ? '函数' : value.slice(0, 40)}）`;
}

const STATE = ['log', 'run', 'reply'];
const before = await heapMegabytes(page);
const first = find(await takeSnapshot(), STATE);
await visitRuns(page, times);
const after = await heapMegabytes(page);
const second = find(await takeSnapshot(), STATE);
await browser.close();
await server.close();

console.log(`打开页面：堆 ${before.toFixed(1)} MB，留着 ${first.runs.size} 次运行`);
console.log(`看过 ${times} 次别的运行：堆 ${after.toFixed(1)} MB，留着 ${second.runs.size} 次运行`);
console.log('其中一份的引用链，最后 8 环：');
for (const link of second.chain(second.last).slice(-8)) console.log(`  → ${link}`);
