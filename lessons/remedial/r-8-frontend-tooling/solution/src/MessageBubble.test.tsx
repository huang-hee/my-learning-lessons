import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { MessageBubble } from './MessageBubble.js';

// 包自己的单元测试：开发时运行，不应该发布给使用方
test('助手的消息带上角色名', () => {
  const html = renderToStaticMarkup(<MessageBubble role="assistant" text="你好" />);
  expect(html).toContain('助手');
  expect(html).toContain('你好');
});
