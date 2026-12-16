import { screen } from '@testing-library/react';

/** 示例共用：最后一条消息（助手的回复）的正文 */
export function lastReply(): string {
  return screen.getAllByRole('listitem').at(-1)?.querySelector('p')?.textContent ?? '';
}
