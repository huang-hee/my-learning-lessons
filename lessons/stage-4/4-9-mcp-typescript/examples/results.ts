// 几种工具结果，转成给模型的文字是什么样。
import type { CallToolResult } from '@modelcontextprotocol/client';
import { toolText } from '../solution/src/registry.ts';

const results: Record<string, CallToolResult> = {
  两段文字: {
    content: [
      { type: 'text', text: '国内差旅报销' },
      { type: 'text', text: '上限每晚 500 元' },
    ],
  },
  只有结构化结果: { content: [], structuredContent: { code: 'A17', limit: 500 } },
  一张图片: { content: [{ type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }] },
  工具失败: { content: [{ type: 'text', text: '未找到制度编号' }], isError: true },
};
for (const [title, result] of Object.entries(results)) {
  console.log(`${title}：${JSON.stringify(toolText(result))}`);
}
