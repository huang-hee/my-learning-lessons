// @vitest-environment jsdom

import { act, type ComponentProps } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { curriculum } from '../theme/lib/data.ts';
import HomePage from '../theme/pages/HomePage.tsx';
import RoadmapPage from '../theme/pages/RoadmapPage.tsx';
import { PROGRESS_KEY } from '../theme/progress/store.ts';
import { getProgressStore } from '../theme/progress/useProgress.ts';

vi.mock('@rspress/core/theme', () => ({
  Link: (props: ComponentProps<'a'>) => <a {...props} />,
}));

const completedAt = '2026-01-01T00:00:00.000Z';
const published = curriculum.lessons.filter((lesson) => lesson.status === 'published');
const publishedStages = new Set(published.map((lesson) => lesson.stage));
let container: HTMLDivElement;
let root: Root | undefined;

function groups() {
  return [...container.querySelectorAll<HTMLDetailsElement>('.mll-home-lessons__group')];
}

function groupForStage(label: string) {
  const group = groups().find(
    (item) => item.querySelector('.mll-home-lessons__stage')?.textContent === label,
  );
  if (!group) throw new Error(`首页目录缺少${label}`);
  return group;
}

function currentGroup() {
  return container.querySelector('.mll-home-lessons__summary[aria-current="step"]');
}

function openGroups() {
  return groups()
    .filter((group) => group.open)
    .map((group) => group.querySelector('.mll-home-lessons__stage')?.textContent);
}

function updatePage(update: () => void) {
  return act(() => {
    update();
    return Promise.resolve();
  });
}

function clickSummary(group: HTMLDetailsElement) {
  return act(() => {
    const toggled = new Promise<void>((resolve) => {
      group.addEventListener('toggle', () => resolve(), { once: true });
    });
    group.querySelector('summary')?.click();
    return toggled;
  });
}

async function hydrateHome() {
  const onRecoverableError = vi.fn();
  await updatePage(() => {
    root = hydrateRoot(container, <HomePage />, { onRecoverableError });
  });
  expect(onRecoverableError).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(async () => {
  await updatePage(() => root?.unmount());
  root = undefined;
  container.remove();
  vi.unstubAllGlobals();
});

describe('首页已上线课程', () => {
  it('首页和学习路线都把第 12 阶段列入主线范围', () => {
    container.innerHTML = renderToString(<HomePage />);
    expect(container.querySelector('.mll-home-trace__hint')?.textContent).toContain('主线 0 → 12');

    container.innerHTML = renderToString(<RoadmapPage />);
    expect(container.querySelector('.mll-page-lead')?.textContent).toContain('主线按 0 → 12');
  });

  it('静态页面按总表显示含已上线课的独立阶段，默认只打开开始学习所在阶段', () => {
    container.innerHTML = renderToString(<HomePage />);

    expect(
      groups().map((group) => group.querySelector('summary')?.firstElementChild?.textContent),
    ).toEqual(
      curriculum.stages
        .filter((stage) => publishedStages.has(stage.id))
        .map((stage) => (stage.optional ? `${stage.id} 组` : `阶段 ${stage.id}`)),
    );
    expect(
      groups().every(
        (group) => group.firstElementChild?.tagName === 'SUMMARY' && !group.hasAttribute('name'),
      ),
    ).toBe(true);
    expect(container.querySelectorAll('.mll-home-lessons__group .mll-lesson-row')).toHaveLength(
      published.length,
    );
    expect(openGroups()).toEqual(['阶段 0']);
    expect(currentGroup()).toBeNull();

    groups()[1]?.querySelector('summary')?.click();
    expect(openGroups()).toEqual(['阶段 0', 'R 组']);
    groups()[0]?.querySelector('summary')?.click();
    expect(openGroups()).toEqual(['R 组']);
  });

  it('hydrate 后按本地进度定位 R 组，手动开合在进度更新后保留，重新访问按新进度定位', async () => {
    localStorage.setItem(
      PROGRESS_KEY,
      JSON.stringify({
        version: 1,
        completed: { 'R.1': completedAt },
        lastVisited: 'R.2',
      }),
    );
    container.innerHTML = renderToString(<HomePage />);
    expect(openGroups()).toEqual(['阶段 0']);

    await hydrateHome();
    expect(openGroups()).toEqual(['R 组']);
    const remedial = groupForStage('R 组');
    expect(remedial.querySelector('.mll-only-desktop')?.textContent).toBe('已完成 1 / 8');
    expect(remedial.querySelector('.mll-lesson-row--current')?.textContent).toContain('R.2');
    expect(currentGroup()).toBe(remedial.querySelector('summary'));
    expect(currentGroup()?.querySelector('.mll-home-lessons__current')?.textContent).toBe('当前');

    await clickSummary(groupForStage('阶段 0'));
    expect(openGroups()).toEqual(['阶段 0', 'R 组']);
    await clickSummary(remedial);
    expect(openGroups()).toEqual(['阶段 0']);
    expect(currentGroup()).toBe(remedial.querySelector('summary'));
    await updatePage(() => {
      getProgressStore().visit('8.17');
    });
    expect(openGroups()).toEqual(['阶段 0']);
    expect(currentGroup()).toBe(groupForStage('阶段 8').querySelector('summary'));

    await updatePage(() => root?.unmount());
    root = createRoot(container);
    await updatePage(() => root?.render(<HomePage />));
    expect(openGroups()).toEqual(['阶段 8']);
  });

  it('全部已上线课程完成后默认收起全部组，仍可手动打开', async () => {
    localStorage.setItem(
      PROGRESS_KEY,
      JSON.stringify({
        version: 1,
        completed: Object.fromEntries(published.map(({ id }) => [id, completedAt])),
      }),
    );
    container.innerHTML = renderToString(<HomePage />);

    await hydrateHome();
    expect(openGroups()).toEqual([]);
    expect(currentGroup()).toBeNull();
    await clickSummary(groupForStage('R 组'));
    expect(openGroups()).toEqual(['R 组']);
  });

  it('保留 hydrate 前的原生开合，hydrate 后能一次收起', async () => {
    localStorage.setItem(
      PROGRESS_KEY,
      JSON.stringify({ version: 1, completed: {}, lastVisited: '8.17' }),
    );
    container.innerHTML = renderToString(<HomePage />);
    groupForStage('阶段 0').querySelector('summary')?.click();
    const remedial = groupForStage('R 组');
    remedial.querySelector('summary')?.click();

    await hydrateHome();
    expect(openGroups()).toEqual(['R 组']);
    expect(currentGroup()).toBe(groupForStage('阶段 8').querySelector('summary'));
    await clickSummary(remedial);
    expect(openGroups()).toEqual([]);
  });

  it('浏览器已在 DOM 展开的阶段可以一次收回', async () => {
    container.innerHTML = renderToString(<HomePage />);
    await hydrateHome();
    const group = groupForStage('R 组');
    group.open = true;
    await clickSummary(group);
    expect(openGroups()).toEqual(['阶段 0']);
  });
});
