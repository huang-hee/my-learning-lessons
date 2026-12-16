import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentType } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, assert, expect, test } from 'vitest';
import type * as PredictionsModule from '../solution/src/predictions.ts';
// 场景用课程自带的这一份，不用被测目录里的：判题比的是预测，场景不能跟着预测改
import * as scenes from '../solution/src/scenarios/index.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { predictions } = (await import(
  join(target, 'src', 'predictions.ts')
)) as typeof PredictionsModule;

// 不用 act：act 会把作用域里的更新攒到最后一起渲染，数出来的次数和浏览器里不一样。
// 这里像浏览器一样派发真实的点击和输入，再等更新自然完成
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const unmounts: (() => void)[] = [];

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
});

/** 不开 StrictMode 挂载，等稳定后把计数清零：之后数到的只是操作引起的渲染 */
async function mount(Component: ComponentType) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() => root.render(<Component />));
  unmounts.push(() => {
    root.unmount();
    container.remove();
  });
  await sleep(20);
  scenes.resetCounts();
  return {
    async click(label: string, times = 1) {
      for (let i = 0; i < times; i += 1) {
        const button = [...container.querySelectorAll('button')].find((item) =>
          item.textContent?.includes(label),
        );
        button!.click();
        await sleep(20); // 每次点击之间留出时间，让这次更新先完成，和真人连点一样
      }
    },
    async type(text: string) {
      const input = container.querySelector('input')!;
      // 用原生 setter 改值再派发 input 事件，React 才会认为用户输入了内容
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(20);
    },
  };
}

/** 等异步的保存返回 */
async function until(check: () => boolean) {
  for (let waited = 0; !check() && waited < 2000; waited += 10) await sleep(10);
  await sleep(20);
}

type Key = keyof PredictionsModule.Predictions;

function expectPrediction(
  key: Key,
  part: string | null,
  value: number | null,
  actual: number,
  topic: string,
) {
  const field = part === null ? `predictions.${key}` : `predictions.${key}.${part}`;
  if (value === null) {
    assert.fail(`${field} 还没有填：把 null 换成你预测的次数\n期望：一个数字\n实际：null`);
  }
  expect(
    value,
    `${field} 是你的预测，期望值是不开 StrictMode 真的渲染一遍数出来的次数。对不上时回看课文「${topic}」`,
  ).toBe(actual);
}

test('预测 ① 与实际一致：点一次「保存」，SaveDraft 渲染几次', async () => {
  const page = await mount(scenes.SaveDraft);
  await page.click('保存');
  await until(() => document.body.textContent?.includes('已保存') ?? false);
  const actual = scenes.renderCount('SaveDraft');
  expectPrediction('saveDraftClick', null, predictions.saveDraftClick, actual, '批处理');
});

test('预测 ② 与实际一致：连点三次「置顶」，PinButton 渲染几次', async () => {
  const page = await mount(scenes.PinButton);
  await page.click('置顶', 3);
  const actual = scenes.renderCount('PinButton');
  expectPrediction('pinThreeClicks', null, predictions.pinThreeClicks, actual, '相同的值');
});

test('预测 ③ 与实际一致：点一次「置顶」，两种写法里 Avatar 各渲染几次', async () => {
  const inline = await mount(scenes.InlineHeader);
  await inline.click('置顶');
  const inlineCount = scenes.renderCount('Avatar');
  const shell = await mount(scenes.ShellHeader);
  await shell.click('置顶');
  const shellCount = scenes.renderCount('Avatar');

  const { inline: inlineGuess, asChildren } = predictions.avatarRenders;
  expectPrediction('avatarRenders', 'inline', inlineGuess, inlineCount, '父组件渲染时');
  expectPrediction('avatarRenders', 'asChildren', asChildren, shellCount, '父组件渲染时');
});

test('预测 ④ 与实际一致：点两次「切换」，两种写法里 DraftBox 各新挂载几次', async () => {
  const plain = await mount(scenes.ModeSwitch);
  await plain.click('切换', 2);
  const plainCount = scenes.mountCount('DraftBox');
  const keyed = await mount(scenes.KeyedModeSwitch);
  await keyed.click('切换', 2);
  const keyedCount = scenes.mountCount('DraftBox');

  const { sameType, withKey } = predictions.draftBoxMounts;
  expectPrediction('draftBoxMounts', 'sameType', sameType, plainCount, '位置和 key');
  expectPrediction('draftBoxMounts', 'withKey', withKey, keyedCount, '位置和 key');
});

test('预测 ⑤ 与实际一致：输入框里打一个字，FilteredList 渲染几次', async () => {
  const page = await mount(scenes.FilteredList);
  await page.type('r');
  const actual = scenes.renderCount('FilteredList');
  expectPrediction(
    'filterOneKey',
    null,
    predictions.filterOneKey,
    actual,
    '在 effect 里同步 state',
  );
});
