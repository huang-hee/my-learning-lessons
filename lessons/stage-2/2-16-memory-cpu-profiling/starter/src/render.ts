// 把消息渲染成 HTML，结果缓存起来：同一条消息常被反复打开。

// region imports
import { markdownToHtml } from './markdown.ts';
import { getMessage } from './messages.ts';
// endregion imports

// region rendered
/** 一条消息渲染好的样子 */
export class RenderedMessage {
  readonly id: string;
  readonly html: string;
  readonly plain: string;
  readonly renderedAt: number;

  constructor(id: string, content: string) {
    this.id = id;
    this.html = markdownToHtml(content);
    this.plain = content.replaceAll('。', '。\n');
    this.renderedAt = Date.now();
  }
}
// endregion rendered

// region cache
const renderCache = new Map<string, RenderedMessage>();

export function renderMessage(id: string): RenderedMessage | null {
  const cached = renderCache.get(id);
  if (cached !== undefined) return cached;
  const message = getMessage(id);
  if (message === null) return null;
  const rendered = new RenderedMessage(message.id, message.content);
  renderCache.set(id, rendered);
  return rendered;
}
// endregion cache
