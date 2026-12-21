// @vitest-environment jsdom

import { renderToString } from 'react-dom/server';
import type { ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import { LessonNav } from '../theme/layout/LessonNav.tsx';
import { getStage } from '../theme/lib/data.ts';

const { progress } = vi.hoisted(() => {
  const completed: Record<string, string> = {};
  return { progress: { completed } };
});
vi.mock('@rspress/core/theme', () => ({ Link: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('../theme/progress/useProgress.ts', () => ({ useProgress: () => progress }));

it('当前课完成时同时显示完成勾和当前高亮，取消完成后保留当前高亮', () => {
  const stage = getStage('1');
  if (!stage) throw new Error('课程总表缺少阶段 1');
  const container = document.createElement('div');
  const renderCurrent = () => {
    container.innerHTML = renderToString(<LessonNav stage={stage} currentLessonId="1.7" />);
    return container.querySelector('.mll-lesson-item--current');
  };

  progress.completed['1.7'] = '2026-01-01T00:00:00.000Z';
  const done = renderCurrent();
  expect(done?.querySelector('.mll-trace__node path')).not.toBeNull();
  expect(done?.querySelector('[aria-current="page"]')?.textContent).toContain('当前课程，已完成');

  delete progress.completed['1.7'];
  const pending = renderCurrent();
  expect(pending?.querySelector('.mll-trace__node path')).toBeNull();
  expect(pending?.querySelector('[aria-current="page"]')?.textContent).toContain('当前课程');
});
