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
/** 最多缓存多少条：常打开的消息远少于这个数，够用；再多就只是占着内存 */
export const MAX_CACHED = 500;

// Map 按插入顺序遍历：最近用过的挪到末尾，满了就删最前面那个，也就是最久没用过的
const renderCache = new Map<string, RenderedMessage>();

export function renderMessage(id: string): RenderedMessage | null {
  const cached = renderCache.get(id);
  if (cached !== undefined) {
    renderCache.delete(id);
    renderCache.set(id, cached);
    return cached;
  }
  const message = getMessage(id);
  if (message === null) return null;
  const rendered = new RenderedMessage(message.id, message.content);
  renderCache.set(id, rendered);
  if (renderCache.size > MAX_CACHED) {
    const oldest = renderCache.keys().next().value!;
    renderCache.delete(oldest);
  }
  return rendered;
}
// endregion cache
