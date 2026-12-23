import { readDocument, toDocument } from '../solution/src/document.ts';

// #region old-file
const old = {
  version: 1,
  nodes: [
    { id: 'read', kind: 'policy', position: { x: 0, y: 0 } },
    { id: 'price', kind: 'price-lookup', position: { x: 280, y: 0 }, vendor: '试用接口' },
    { id: 'check', kind: 'region', position: { x: 280, y: 200 } },
    { id: 'sort', kind: 'branch', position: { x: 560, y: 200 } },
  ],
  edges: [
    {
      id: 'link-1',
      source: 'read',
      sourceHandle: 'citation',
      target: 'price',
      targetHandle: 'source',
    },
    {
      id: 'link-2',
      source: 'check',
      sourceHandle: 'decision',
      target: 'sort',
      targetHandle: 'decision',
    },
  ],
};
// #endregion old-file

const result = readDocument(JSON.stringify(old));
if (!result.ok) throw new Error(result.message);
for (const node of result.nodes) console.log(node.id, '画成', node.type);
const saved = toDocument(result.nodes, result.edges);
for (const node of saved.nodes) console.log(JSON.stringify(node));
for (const { id, target, targetHandle } of saved.edges)
  console.log(`${id} 接到 ${target} 的 ${targetHandle}`);

for (const [name, file] of [
  ['版本是 9', { ...old, version: 9 }],
  ['版本是 valueOf', { ...old, version: 'valueOf' }],
  ['编号重复', { ...old, nodes: [old.nodes[0], old.nodes[0]] }],
  ['端口写错', { ...old, edges: [{ ...old.edges[0], sourceHandle: 'excerpt' }] }],
] as const) {
  const failed = readDocument(JSON.stringify(file));
  console.log(`${name}：${failed.ok ? '读取成功' : failed.message}`);
}
