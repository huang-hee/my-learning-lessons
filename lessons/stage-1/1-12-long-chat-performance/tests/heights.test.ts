import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import type * as HeightsModule from '../solution/src/heights.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { createHeights } = (await import(join(target, 'src', 'heights.ts'))) as typeof HeightsModule;

/** 失败说明分三段：发生了什么、期望什么、实际是什么 */
function fail(what: string, expected: unknown, actual: unknown): never {
  throw new Error(`${what}\n期望：${String(expected)}\n实际：${String(actual)}`);
}

function expectValue(what: string, actual: unknown, expected: unknown) {
  if (actual !== expected) fail(what, expected, actual);
}

/** 可重复的伪随机数，每次判题的操作都一样 */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

test('更新一条消息的高度后，后面每一条的位置都跟着变', () => {
  const heights = createHeights(1000, 50);
  expectValue('1000 条、每条估计 50 像素时，总高度不对', heights.total(), 50_000);
  expectValue('第 10 条的顶部位置不对', heights.offsetOf(10), 500);
  expectValue('滚动位置 499 应该落在第 9 条', heights.indexAt(499), 9);
  expectValue('滚动位置 500 应该落在第 10 条', heights.indexAt(500), 10);

  expectValue('第 10 条从 50 变成 80，set 应该返回变化量', heights.set(10, 80), 30);
  expectValue('高度没变时 set 应该返回 0', heights.set(10, 80), 0);
  expectValue('第 10 条变高不影响它自己的顶部', heights.offsetOf(10), 500);
  expectValue('第 10 条变高 30 后，第 11 条的顶部应该往下移 30', heights.offsetOf(11), 580);
  expectValue('第 10 条变高 30 后，最后一条的顶部也要往下移 30', heights.offsetOf(999), 49_980);
  expectValue('第 10 条变高 30 后，总高度不对', heights.total(), 50_030);
  expectValue('滚动位置 579 应该还在第 10 条里', heights.indexAt(579), 10);

  // 随机地改高度、查位置，和逐条累加的结果比
  const sizes: number[] = Array.from({ length: 1000 }, (_, index) => (index === 10 ? 80 : 50));
  const offsetOf = (index: number) => sizes.slice(0, index).reduce((sum, size) => sum + size, 0);
  const random = seeded(12);
  for (let step = 0; step < 300; step += 1) {
    const index = Math.floor(random() * 1000);
    const height = 20 + Math.floor(random() * 180);
    heights.set(index, height);
    sizes[index] = height;
    const probe = Math.floor(random() * 1000);
    const expected = offsetOf(probe);
    if (heights.offsetOf(probe) !== expected) {
      fail(
        `第 ${step + 1} 次把第 ${index} 条改成 ${height} 像素之后，第 ${probe} 条的顶部位置不对：前面任何一条变了，后面的位置都要重算`,
        expected,
        heights.offsetOf(probe),
      );
    }
    const inside = expected + Math.floor(random() * sizes[probe]!);
    expectValue(`滚动位置 ${inside} 在第 ${probe} 条的范围里`, heights.indexAt(inside), probe);
  }

  heights.setCount(1200);
  const total = sizes.reduce((sum, size) => sum + size, 0) + 200 * 50;
  expectValue('追加 200 条之后，新的项按估计高度计入总高度', heights.total(), total);
  expectValue('追加之后，第 1200 条的位置就是总高度', heights.offsetOf(1200), total);
});

test('按滚动位置找消息是对数级：20 万条里查 5 万次不到 300 毫秒', () => {
  const count = 200_000;
  const heights = createHeights(count, 50);
  const random = seeded(3);
  for (let step = 0; step < 1000; step += 1) {
    heights.set(Math.floor(random() * count), 20 + Math.floor(random() * 180));
  }
  const total = heights.total();
  const budget = 300;
  const started = performance.now();
  for (let query = 1; query <= 50_000; query += 1) {
    const offset = Math.floor(random() * total);
    const index = heights.indexAt(offset);
    if (heights.offsetOf(index) > offset || heights.offsetOf(index + 1) <= offset) {
      fail(
        `滚动位置 ${offset} 找到的第 ${index} 条并不包含这个位置`,
        '包含这个位置的那一条',
        `第 ${index} 条`,
      );
    }
    // 每查 1000 次看一眼时间，逐条累加的写法不用等它跑完
    if (query % 1000 === 0 && performance.now() - started > budget) {
      fail(
        `查到第 ${query} 次时已经用了 ${Math.round(performance.now() - started)} 毫秒：每次都从第一条开始累加，一次要加十万次。用前缀和存好每一条的位置，再二分查找`,
        `5 万次在 ${budget} 毫秒内查完`,
        `${query} 次就用了 ${Math.round(performance.now() - started)} 毫秒`,
      );
    }
  }
});
