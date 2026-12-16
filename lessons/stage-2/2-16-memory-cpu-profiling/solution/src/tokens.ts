// 数 token、把历史截到模型放得下的长度。

// region imports
import type { ChatMessage } from './messages.ts';
// endregion imports

// region count
/** 粗略地数 token：一个汉字算一个，连续的字母数字算一个，每个标点算一个，空白不算 */
export function countTokens(text: string): number {
  let tokens = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) {
      tokens += 1;
      inWord = false;
    } else if (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122)
    ) {
      if (!inWord) tokens += 1;
      inWord = true;
    } else {
      inWord = false;
      if (code > 32) tokens += 1;
    }
  }
  return tokens;
}
// endregion count

// region fit
/** 从最早的消息开始丢，直到剩下的消息一共不超过 maxTokens；最后一条无论多长都留着 */
export function fitToContext(messages: readonly ChatMessage[], maxTokens: number): ChatMessage[] {
  // 每条只数一次；丢掉一条，就从总数里减去它的数
  const counts = messages.map((m) => countTokens(m.content));
  let total = counts.reduce((sum, n) => sum + n, 0);
  let start = 0;
  while (messages.length - start > 1 && total > maxTokens) {
    total -= counts[start]!;
    start += 1;
  }
  return messages.slice(start);
}
// endregion fit
