// 结构阶段里 Schema 判不出的四种诊断：重名的节点、边的端点不存在、重复的边、连到自己。
// 用来核对 fixtures/workflow/invalid/ 的期望，只给出诊断码和位置。
export function checkStructure({ nodes, edges }, pointer = '') {
  const issues = [];
  const ids = new Set();
  nodes.forEach(({ id, body }, index) => {
    const at = `${pointer}/nodes/${index}`;
    if (ids.has(id)) issues.push({ code: 'duplicate_node_id', pointer: `${at}/id` });
    ids.add(id);
    if (body !== undefined) issues.push(...checkStructure(body, `${at}/body`));
  });
  const seen = new Set();
  edges.forEach(({ from, port = 'ok', to }, index) => {
    const at = `${pointer}/edges/${index}`;
    if (!ids.has(from)) issues.push({ code: 'unknown_edge_endpoint', pointer: `${at}/from` });
    if (!ids.has(to)) issues.push({ code: 'unknown_edge_endpoint', pointer: `${at}/to` });
    if (from === to) issues.push({ code: 'self_edge', pointer: at });
    const key = [from, port, to].join(' ');
    if (seen.has(key)) issues.push({ code: 'duplicate_edge', pointer: at });
    seen.add(key);
  });
  return issues;
}
