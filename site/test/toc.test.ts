import { describe, expect, it } from 'vitest';
import { pickActiveId, type TocHeader } from '../theme/layout/toc-logic.ts';

const headers: TocHeader[] = [
  { id: 'a', text: 'A', depth: 2 },
  { id: 'b', text: 'B', depth: 2 },
  { id: 'c', text: 'C', depth: 2 },
];

describe('pickActiveId', () => {
  it('取最后一个滚过参考线的标题', () => {
    const tops: Record<string, number> = { a: -500, b: 50, c: 900 };
    expect(pickActiveId(headers, (id) => tops[id], false)).toBe('b');
  });

  it('还没滚到第一个标题时高亮第一个', () => {
    const tops: Record<string, number> = { a: 400, b: 900, c: 1400 };
    expect(pickActiveId(headers, (id) => tops[id], false)).toBe('a');
  });

  it('页面到底时高亮最后一节，即使它没滚过参考线', () => {
    const tops: Record<string, number> = { a: -900, b: 120, c: 500 };
    expect(pickActiveId(headers, (id) => tops[id], true)).toBe('c');
  });

  it('没有标题时返回 undefined', () => {
    expect(pickActiveId([], () => 0, true)).toBeUndefined();
  });
});
