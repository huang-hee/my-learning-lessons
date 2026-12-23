/** 练习要改写的一组工具函数，原来是 JavaScript 写的。 */

// region text
/** 把标题变成可以放进网址的短名：小写，空白和标点换成连字符。 */
export function slug(title) {
  if (title == null) return '';
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');
}

/** 列表里的一行预览：换行压成空格，最多留 max 个字符。 */
export function preview(text, max) {
  if (text == null) return '';
  const line = text.trim().replace(/\s+/g, ' ');
  const chars = [...line];
  return chars.length <= max ? line : `${chars.slice(0, max).join('')}…`;
}
// endregion text

// region money
/** 金额就是一个数字，单位是分；忘了检查负数，也分不清它和别的数字。 */
export function formatMoney(cents) {
  return `${(cents / 100).toFixed(2)} 元`;
}
// endregion money

// region message
const ROLES = ['system', 'user', 'assistant', 'tool'];

/** 认不出时返回 undefined，调用方经常忘记判断。 */
export function parseRole(text) {
  return ROLES.find((role) => role === text?.trim().toLowerCase());
}

/** 消息是对象字面量，少写一个字段也没人管。 */
export function createMessage(conversationId, role, content, cost = 0) {
  return { conversationId, role, content, cost };
}
// endregion message

// region transcript
// region count
export function count(messages, conversationId) {
  return messages.filter((message) => message.conversationId === conversationId).length;
}
// endregion count

const SPEAKERS = { user: '用户', assistant: '助手', tool: '工具' };

export function render(messages) {
  const lines = messages
    .filter((message) => message.role !== 'system')
    .map((message) => `${SPEAKERS[message.role]}：${preview(message.content, 20)}`);
  const total = messages.reduce((sum, message) => sum + message.cost, 0);
  return [...lines, `费用：${formatMoney(total)}`].join('\n');
}
// endregion transcript
