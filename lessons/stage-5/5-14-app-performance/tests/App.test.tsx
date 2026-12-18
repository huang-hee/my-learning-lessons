import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import type * as feedModule from '../solution/src/auditFeed.ts';
import type * as rowsModule from '../solution/src/visibleRows.ts';

const here = dirname(fileURLToPath(import.meta.url));
const target = process.env['LESSON_TARGET'] ?? join(here, '..', 'solution');
const auditModule = join(target, 'src', 'audit.tsv?raw');
let auditLoads: number;
let App: typeof AppModule.App;
let visibleRows: typeof rowsModule.visibleRows;
let AuditSnapshot: typeof feedModule.AuditSnapshot;
let auditFeed: typeof feedModule.auditFeed;
let subscribeAudit: typeof feedModule.subscribeAudit;

function requireBehavior(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

beforeEach(async () => {
  // 基线脚本故意留下订阅。每条用例重新加载页面模块，不继承之前的监听集合。
  vi.resetModules();
  auditLoads = 0;
  vi.doMock(auditModule, async (importOriginal) => {
    auditLoads += 1;
    return importOriginal();
  });
  ({ App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule);
  ({ visibleRows } = (await import(join(target, 'src', 'visibleRows.ts'))) as typeof rowsModule);
  ({ AuditSnapshot, auditFeed, subscribeAudit } = (await import(
    join(target, 'src', 'auditFeed.ts')
  )) as typeof feedModule);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.doUnmock(auditModule);
});

test('首屏挂载可视会话并把额外 DOM 行限制在小窗口内', () => {
  const { container } = render(<App />);
  const rows = [...container.querySelectorAll<HTMLElement>('[data-session]')];
  requireBehavior(
    rows[0]?.dataset['session'] === 'TR-00001' &&
      rows.some((row) => row.dataset['session'] === 'TR-00007') &&
      rows.length <= 13,
    `首屏行数超出窗口或漏了可视行。\n期望：首屏含 TR-00001 和 TR-00007，DOM 行数不超过 13。\n实际：首行 ${rows[0]?.dataset['session']}，总共 ${rows.length} 行。`,
  );
});

test('滚动经过半行时仍覆盖视口上下两端', () => {
  const { start, end } = visibleRows(12_000, 10_405, 364);
  requireBehavior(
    start <= 200 && end > 207 && end - start <= 14,
    `滚到半行后漏行或窗口过大。\n期望：返回下标区间包含 200～207，最多 14 行。\n实际：区间为 [${start}, ${end})。`,
  );
  const taller = visibleRows(12_000, 10_405, 701);
  requireBehavior(
    taller.start <= 200 && taller.end > 213 && taller.end - taller.start <= 20,
    `视口变高后仍按旧高度挂载。\n期望：701px 高的视口包含下标 200～213，最多 20 行。\n实际：区间为 [${taller.start}, ${taller.end})。`,
  );
});

test('列表末尾、记录不足一屏和空列表都返回有效窗口', () => {
  const tail = visibleRows(12_000, 800_000, 312);
  const small = visibleRows(2, 35, 364);
  const empty = visibleRows(0, 35, 364);
  const top = visibleRows(12_000, 0, 364);
  const negative = visibleRows(12_000, -500, 364);
  requireBehavior(
    tail.start >= 11_988 &&
      tail.start <= 11_994 &&
      tail.end === 12_000 &&
      small.start === 0 &&
      small.end === 2 &&
      empty.start === 0 &&
      empty.end === 0,
    `窗口没有按记录数量和视口大小收边。\n期望：尾部窗口包含末 6 行且最多 12 行，短列表 [0, 2)，空列表 [0, 0)。\n实际：${JSON.stringify({ tail, small, empty })}。`,
  );
  requireBehavior(
    negative.start === top.start && negative.end === top.end,
    `负滚动偏移改变了顶部窗口。\n期望：偏移 -500px 时仍是顶部窗口 [${top.start}, ${top.end})。\n实际：区间为 [${negative.start}, ${negative.end})。`,
  );

  render(<App />);
  const scroller = screen.getByRole('region', { name: '历史会话滚动区' });
  scroller.scrollTop = 12_000 * 52 - 364;
  fireEvent.scroll(scroller);
  const last = [...scroller.querySelectorAll<HTMLElement>('[data-session]')].at(-1);
  const lastId = last?.dataset['session'];
  const position = last && getComputedStyle(last);
  const lastTop = [position?.top, position?.insetBlockStart].find(
    (value) => value && value !== 'auto',
  );
  requireBehavior(
    lastId === 'TR-12000' && lastTop === '623948px',
    `滚到底后，实际挂载的末条会话或位置错误。\n期望：TR-12000 在原始位置 623948px。\n实际：末条 ${lastId ?? '无'}，位置 ${lastTop ?? '无'}。`,
  );
});

test('生产构建把核对记录数据移出首屏静态资源，打开面板后才加载', async () => {
  let location: unknown;
  try {
    const result = execFileSync(
      process.execPath,
      [join(here, '..', 'examples', 'measure-build.mjs'), '--target', target],
      { encoding: 'utf8', timeout: 12_000 },
    );
    location = (JSON.parse(result) as { auditLocation: string }).auditLocation;
  } catch {
    throw new Error(
      '生产构建未生成可读取的报告。\n期望：两类资源可从构建清单区分。\n实际：构建失败或超时，请先检查构建。',
    );
  }
  requireBehavior(
    location === 'deferred',
    `首屏资源仍携带记录，或后续资源内缺少记录。\n期望：AR-1600 只出现在延迟资源。\n实际：${String(location)}。`,
  );

  render(<App />);
  await vi.dynamicImportSettled();
  requireBehavior(
    auditLoads === 0,
    `面板未打开时页面已经读取核对记录。\n期望：点击打开前不加载 TSV。\n实际：TSV 模块已加载 ${auditLoads} 次。`,
  );
  fireEvent.click(screen.getByRole('button', { name: '打开核对记录' }));
  await vi.dynamicImportSettled();
  requireBehavior(
    auditLoads > 0,
    '点击打开面板后仍未加载核对记录。\n期望：页面在打开面板后读取 TSV。\n实际：TSV 模块未加载。',
  );
}, 15_000);

test('打开记录后展示同一份数据并能接收模拟更新', async () => {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: '打开核对记录' }));
  try {
    await screen.findByText('1,600 条本地核对记录');
    await waitFor(() => requireBehavior(auditFeed.size() > 0, '面板还没有注册更新订阅'));
    fireEvent.click(screen.getByRole('button', { name: '发送一次模拟更新' }));
    await screen.findByText('已收到更新，当前快照含 1600 条记录');
  } catch {
    throw new Error(
      '打开面板后没有得到完整记录或更新。\n期望：1,600 条本地核对记录，模拟更新后显示快照含 1600 条。\n实际：未找到对应内容。',
    );
  }
  const panel = screen.getByRole('region', { name: '核对记录' });
  const record = panel.textContent?.match(/AR-0001(?!\d)[\s\S]*?(?=AR-\d{4}(?!\d)|$)/u)?.[0] ?? '';
  requireBehavior(
    /住宿上限\s*[:：]?\s*650\s*元\s*\/\s*晚/u.test(record) && /\bTRAVEL-07\b/u.test(record),
    `核对记录首条的政策内容与本地数据不一致。\n期望：AR-0001 展示住宿上限 650 元 / 晚，来源住宿标准（TRAVEL-07）。\n实际：${record || '未找到 AR-0001'}。`,
  );
});

test('关闭旧记录后只向当前面板分发更新', () => {
  const old = vi.fn();
  const current = vi.fn();
  const releaseOld = subscribeAudit(new AuditSnapshot('第一行\n第二行'), old);
  const releaseCurrent = subscribeAudit(new AuditSnapshot('当前行'), current);
  try {
    releaseOld();
    auditFeed.publish();
    requireBehavior(
      old.mock.calls.length === 0 &&
        current.mock.calls.length === 1 &&
        current.mock.calls[0]?.[0] === 1,
      `已关闭面板仍收到更新或当前记录数据错误。\n期望：旧订阅 0 次，新订阅 1 次且参数为 1。\n实际：旧 ${JSON.stringify(old.mock.calls)}，新 ${JSON.stringify(current.mock.calls)}。`,
    );
  } finally {
    releaseOld();
    releaseCurrent();
  }
});

test('连续打开和关闭记录后活跃订阅数回到初始值', async () => {
  const before = auditFeed.size();
  render(<App />);
  for (let cycle = 0; cycle < 3; cycle += 1) {
    fireEvent.click(screen.getByRole('button', { name: '打开核对记录' }));
    await screen.findByText('1,600 条本地核对记录');
    fireEvent.click(screen.getByRole('button', { name: '关闭记录' }));
  }
  requireBehavior(
    auditFeed.size() === before,
    `关闭面板后有订阅仍持有快照。\n期望：活跃订阅数回到 ${before}。\n实际：${auditFeed.size()}。`,
  );
});
