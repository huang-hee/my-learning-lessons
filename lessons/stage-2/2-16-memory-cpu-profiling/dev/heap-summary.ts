// 读 .heapsnapshot 文件，按构造函数统计对象个数：和 DevTools 的 Summary 视图里「×个数」是同一个数。
import { readFileSync } from 'node:fs';

interface Snapshot {
  snapshot: { meta: { node_fields: string[]; node_types: [string[]] } };
  nodes: number[];
  strings: string[];
}

export function countByConstructor(file: string): Map<string, number> {
  const data = JSON.parse(readFileSync(file, 'utf8')) as Snapshot;
  const fields = data.snapshot.meta.node_fields;
  const types = data.snapshot.meta.node_types[0];
  const width = fields.length;
  const typeAt = fields.indexOf('type');
  const nameAt = fields.indexOf('name');
  const counts = new Map<string, number>();
  for (let i = 0; i < data.nodes.length; i += width) {
    if (types[data.nodes[i + typeAt]!] !== 'object') continue;
    const name = data.strings[data.nodes[i + nameAt]!]!;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}
