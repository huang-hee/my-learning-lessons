import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { App } from '../solution/src/App.tsx';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('取消后保留住宿错误，只在整轮失败时开放重试', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  render(<App />);
  fireEvent.change(screen.getByRole('combobox', { name: '演示场景' }), {
    target: { value: 'failure' },
  });
  const start = screen.getByRole('button', { name: '开始运行' });
  const retry = () => screen.getByRole<HTMLButtonElement>('button', { name: '重试核对住宿' });

  fireEvent.click(start);
  await act(() => vi.advanceTimersByTimeAsync(1400));
  expect(retry().disabled).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: '取消运行' }));
  expect(screen.getByRole('status').textContent).toContain('已取消');
  expect(screen.getByText('核对住宿：住宿核对暂不可用，请重试')).toBeTruthy();
  expect(retry().disabled).toBe(true);

  fireEvent.click(start);
  await act(() => vi.runAllTimersAsync());
  expect(screen.getByRole('status').textContent).toContain('运行失败');
  expect(retry().disabled).toBe(false);
});
