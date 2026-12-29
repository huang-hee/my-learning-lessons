// 工具定义每次请求都要带上，看看 60 个工具有多长，按任务筛选后还剩多少。
import { ToolRegistry } from '../solution/src/registry.ts';

const registry = new ToolRegistry();
const client = { callTool: () => Promise.reject(new Error('这个示例只看工具定义')) };
for (const server of ['travel', 'benefits', 'calendar', 'documents', 'tickets', 'assets']) {
  const tools = Array.from({ length: 10 }, (_, index) => ({
    name: `action_${index + 1}`,
    description: `${server} 服务的第 ${index + 1} 个操作，按编号处理一条记录`,
    inputSchema: {
      type: 'object' as const,
      properties: { code: { type: 'string', description: '记录编号' } },
      required: ['code'],
    },
  }));
  registry.add(server, client, tools);
}

// #region pick
const allowed = ['travel__', 'calendar__'];
const all = registry.definitions();
const picked = all.filter((tool) =>
  allowed.some((prefix) => tool.function.name.startsWith(prefix)),
);
// #endregion pick

for (const [title, tools] of [
  ['全部', all],
  ['只留差旅和日历', picked],
] as const) {
  console.log(`${title}：${tools.length} 个工具，定义共 ${JSON.stringify(tools).length} 个字符`);
}
