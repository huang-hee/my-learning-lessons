// @vitest-environment jsdom

import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useFocusTrap } from '../theme/layout/useFocusTrap.ts';

function Dialog() {
  const dialog = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useFocusTrap(true, dialog, () => {}, field);
  return (
    <div ref={dialog}>
      <input ref={field} />
      <button type="button">关闭</button>
      <a href="/lesson/" tabIndex={-1}>
        结果
      </a>
    </div>
  );
}

it('搜索框和关闭按钮之间循环，Tab 跳过可点击但不参与键盘遍历的结果链接', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const offsetParent = vi
    .spyOn(HTMLElement.prototype, 'offsetParent', 'get')
    .mockReturnValue(container);
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() => root.render(<Dialog />));
    const field = container.querySelector('input');
    const close = container.querySelector('button');
    expect(document.activeElement).toBe(field);

    const pressTab = (shiftKey: boolean) =>
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true }),
      );
    expect(pressTab(true)).toBe(false);
    expect(document.activeElement).toBe(close);
    expect(pressTab(false)).toBe(false);
    expect(document.activeElement).toBe(field);
  } finally {
    act(() => root.unmount());
    container.remove();
    offsetParent.mockRestore();
    vi.unstubAllGlobals();
  }
});
