// 起始代码、每次只改一处、全部改完，同一个操作各量几轮，取中位数。
//   node dev/measure.ts [startup|export|stream|stream-empty|typing|search-memory|memory …]
//     [--rounds 5] [--cpu 4] [--mine <代码目录>] [--limit 1.2]
import { loadavg } from 'node:os';
import { parseArgs } from 'node:util';
import { openBrowser, type Page } from '../../5-8-react-flow-basics/dev/browser.ts';
import * as scenarios from './scenarios.ts';
import { serve, variant, type Change } from './variants.ts';

type Plan = {
  title: string;
  run: (page: Page) => Promise<Record<string, number>>;
  one: Change[];
  key: string;
};

// region plans
/** 每种操作只比较和它有关的改动。key 是 --limit 比较的那个数字 */
const plans = {
  startup: { title: '打开页面（慢网）', run: scenarios.startup, one: ['加载'], key: '首次绘制' },
  export: { title: '导出记录（慢网）', run: scenarios.exporting, one: ['加载'], key: '直接点' },
  stream: {
    title: '流式回答 1200 片，筛选框里留着关键词',
    run: (page) => scenarios.stream(page),
    one: ['按帧合并', '渲染范围', '搜索'],
    key: '主线程忙 %',
  },
  'stream-empty': {
    title: '流式回答 1200 片，筛选框空着',
    run: (page) => scenarios.stream(page, ''),
    one: ['按帧合并', '渲染范围', '搜索'],
    key: '主线程忙 %',
  },
  typing: { title: '在筛选框打 6 个字母', run: scenarios.typing, one: ['搜索'], key: '交互' },
  'search-memory': {
    title: '筛选一次之后的内存',
    run: scenarios.searchMemory,
    one: ['搜索'],
    key: '筛选后 MB',
  },
  memory: {
    title: '看过 10 次运行',
    run: scenarios.memory,
    one: ['缓存'],
    key: '看过 10 次运行后 MB',
  },
} satisfies Record<string, Plan>;
// endregion plans
const all: Change[] = ['加载', '按帧合并', '渲染范围', '搜索', '缓存'];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    rounds: { type: 'string', default: '5' },
    cpu: { type: 'string', default: '4' },
    mine: { type: 'string' },
    limit: { type: 'string' },
  },
});
const names = (positionals.length ? positionals : Object.keys(plans)) as (keyof typeof plans)[];

console.log(
  `生产构建，CPU 降速 ${values.cpu} 倍，每项 ${values.rounds} 轮取中位数；1 分钟负载 ${loadavg()[0]!.toFixed(1)}`,
);
for (const name of names) {
  const { title, run, one, key } = plans[name];
  const servers = new Map<string, Awaited<ReturnType<typeof serve>>>();
  servers.set('起始代码', await serve(...variant([])));
  for (const change of one) servers.set(`只改${change}`, await serve(...variant([change])));
  if (one.length > 1) servers.set('这几处都改', await serve(...variant(one)));
  if (one.length < all.length) servers.set('全部改完', await serve(...variant(all)));
  if (values.mine) servers.set('我的代码', await serve(...variant(all, values.mine)));

  const samples = new Map<string, Record<string, number>[]>();
  const browser = await openBrowser();
  // region rounds
  for (let round = 0; round < Number(values.rounds); round += 1) {
    // 一轮里每份代码各量一次，机器忽快忽慢时大家一起变；相邻两轮顺序相反
    const order = round % 2 === 0 ? [...servers] : [...servers].reverse();
    for (const [label, { url }] of order) {
      const page = await scenarios.openPage(browser, url, {
        cpu: Number(values.cpu),
        slowNetwork: name === 'startup' || name === 'export',
      });
      samples.set(label, [...(samples.get(label) ?? []), await run(page)]);
      await page.close();
    }
  }
  // endregion rounds
  await browser.close();
  for (const server of servers.values()) await server.close();

  console.log(`\n${title}`);
  for (const label of servers.keys()) {
    const rounds = samples.get(label)!;
    const cells = Object.keys(rounds[0]!).map((key) => {
      const values = rounds.map((round) => round[key]!);
      const [low, high] = [Math.min(...values), Math.max(...values)];
      const digits = high < 100 ? 1 : 0;
      return `${key} ${scenarios.median(values).toFixed(digits)}（${low.toFixed(digits)}～${high.toFixed(digits)}）`;
    });
    console.log(`  ${label}\n    ${cells.join('　')}`);
  }

  // region limit
  // 只比较同一次运行里量到的两份代码，换一台机器也成立
  if (values.mine && values.limit) {
    const middle = (label: string) =>
      scenarios.median(samples.get(label)!.map((round) => round[key]!));
    const ratio = middle('我的代码') / middle('全部改完');
    const slow = ratio > Number(values.limit);
    console.log(
      `  ${key}：我的代码是全部改完的 ${ratio.toFixed(2)} 倍，${slow ? '超过' : '没有超过'} ${values.limit}`,
    );
    if (slow) process.exitCode = 1;
  }
  // endregion limit
}
