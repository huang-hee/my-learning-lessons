import { connectToolClient, directoryTransport } from './client.ts';
import { withToolRegistry, type ServerSource } from './index.ts';

const sources: ServerSource[] = (['travel', 'benefits'] as const).map((id) => ({
  id,
  connect: () => connectToolClient(directoryTransport(id)),
}));
const selected = process.argv.includes('--travel-only') ? sources.slice(0, 1) : sources;

try {
  await withToolRegistry(selected, async (registry) => {
    console.log('第一幕：配置选中的服务和列出的工具');
    console.log(`  服务：${selected.map(({ id }) => id).join('、')}`);
    for (const tool of registry.definitions()) console.log(`  ${tool.name}：${tool.description}`);

    console.log('第二幕：用同一个编号查询各服务');
    for (const tool of registry.definitions()) {
      const result = await registry.call(tool.name, { code: 'A17' });
      console.log(`  ${tool.name} → ${JSON.stringify(result.content)}`);
    }

    console.log('第三幕：工具报告业务失败');
    const result = await registry.call('travel__lookup', { code: 'Z99' });
    console.log(`  isError：${String(result.isError)}；内容：${JSON.stringify(result.content)}`);
  });
  console.log('第四幕：已关闭本次打开的 MCP 连接');
} catch (error) {
  console.log(`示例未完成：${error instanceof Error ? error.message : String(error)}`);
}
