import { LEGACY_ACCOUNT, startLegacy, type Fault } from '../legacy/server.ts';
import {
  equal,
  fail,
  fakeClock,
  goodRows,
  loadClient,
  loadStore,
  loadSync,
  outcomeOf,
  requirement,
  scriptedSource,
  within,
  withStore,
} from './support.ts';

const START = Date.parse('2025-08-01T02:00:00Z');
const NEW_ROW = '9001|新城市|员工|500.00|2025-07-01||00042731|';
/** 170 行是 4 页。取到空页才停的写法会多取一次第 5 页，不算错 */
const existing = (pages: readonly number[]) => pages.filter((page) => page <= 4);
const idsOf = (rows: readonly string[]) => rows.map((row) => row.split('|')[0] ?? '').sort();

requirement('同步完成后，收下加隔离等于源数据行数，隔离行写明页码、行号和原因', async () => {
  const { createLegacyClient } = await loadClient();
  const { syncStandards } = await loadSync();
  const { listQuarantine, listStandards } = await loadStore();
  const faults: Record<number, Fault> = { 3: 'hang', 5: 'error', 7: 'expire' };
  const clock = fakeClock();
  const legacy = await startLegacy({
    fault: ({ index }) => faults[index],
    now: () => clock.now(),
  });
  try {
    await withStore(async (db) => {
      const client = createLegacyClient({
        origin: legacy.origin,
        ...LEGACY_ACCOUNT,
        timeoutMs: 400,
        clock,
      });
      const report = await within(
        '从老系统同步 4 页',
        syncStandards(client, db, () => START),
      );
      equal(report, { total: 164, accepted: 154, quarantined: 10 }, '对账：同步报告');
      const standards = listStandards(db);
      equal(standards.length, 154, '快照里收下的行数');
      equal(
        standards.find(({ sourceId }) => sourceId === '1010'),
        {
          sourceId: '1010',
          city: '上海',
          grade: '经理',
          nightlyLimitMinor: 80_000,
          effectiveFrom: '2025-07-01',
          effectiveTo: null,
          maintainer: null,
        },
        '序号 1010 这一行存进快照的内容',
      );
      const quarantine = listQuarantine(db);
      equal(
        quarantine.map(({ sourceId, page, line, raw }) => ({ sourceId, page, line, raw })),
        legacy.rows.slice(0, 10).map((raw, index) => ({
          sourceId: raw.split('|')[0],
          page: 1,
          line: index + 1,
          raw,
        })),
        '隔离区的序号、页码、行号（从 1 数）和原文。1171、1172 是同一城市、职级、生效日期的两行，都要隔离',
      );
      const silent = quarantine.find(({ reason }) => !reason.trim());
      if (silent) fail('隔离区有一行没写原因', '每行都写明原因', `序号 ${silent.sourceId}`);
    });
  } finally {
    await legacy.stop();
  }
  // 行数正好是整页时，最后一页是空的
  await withStore(async (db) => {
    const source = scriptedSource(goodRows(100));
    const report = await within(
      '同步正好 100 行',
      syncStandards(source.client, db, () => START),
    );
    equal(report, { total: 100, accepted: 100, quarantined: 0 }, '源数据正好两整页时的报告');
  });
  // 几行都没有序号时，不能当成同一行互相覆盖
  for (const id of ['NULL', '-', '']) {
    await withStore(async (db) => {
      const missing = ['上海', '北京'].map((city) => `${id}|${city}|员工|650|2025-07-01|||`);
      const what = `有两行的序号写成 '${id}'`;
      const outcome = await outcomeOf(
        within(
          what,
          syncStandards(scriptedSource([...goodRows(2), ...missing]).client, db, () => START),
        ),
      );
      if ('error' in outcome) {
        fail(what, '两行都进隔离区，其余照常收下', `同步抛出了错误：${String(outcome.error)}`);
      }
      equal(outcome.value, { total: 4, accepted: 2, quarantined: 2 }, `${what}，同步报告`);
      equal(
        listQuarantine(db).map(({ raw }) => raw),
        missing,
        `${what}，隔离区里的原文`,
      );
    });
  }
});

requirement('中途断开后从断点续跑：已存的页不再取，不重不漏；断点超过 1 小时就从头取', async () => {
  const { syncStandards } = await loadSync();
  const { listStandards } = await loadStore();
  const rows = goodRows(170);
  for (const [label, laterMs, expectedPages] of [
    ['隔 1 分钟再运行', 60_000, [3, 4]],
    ['隔 1 天再运行', 86_400_000, [1, 2, 3, 4]],
  ] as const) {
    await withStore(async (db, reopen) => {
      const broken = scriptedSource(rows, (_, page) => {
        if (page === 3) throw new Error('连接断开');
      });
      const first = await outcomeOf(
        within(
          '取第 3 页时断开',
          syncStandards(broken.client, db, () => START),
        ),
      );
      if ('value' in first) fail('取第 3 页时断开', '同步抛出错误', '同步返回了成功的报告');
      const source = scriptedSource(rows);
      const again = reopen();
      await within(
        '重新启动程序后续跑',
        syncStandards(source.client, again, () => START + laterMs),
      );
      equal(existing(source.pages), expectedPages, `第 3 页断开，${label}，取的页`);
      equal(
        listStandards(again).map(({ sourceId }) => sourceId),
        idsOf(rows),
        `第 3 页断开，${label}，快照里的序号`,
      );
    });
  }
  // 存到一半出错：这一页不能算存过
  await withStore(async (db, reopen) => {
    db.exec(`CREATE TRIGGER disk_full BEFORE INSERT ON source_row
      WHEN new.page = 2 AND new.line = 30
      BEGIN SELECT RAISE(ABORT, '磁盘写满'); END`);
    await outcomeOf(
      within(
        '存第 2 页时磁盘写满',
        syncStandards(scriptedSource(rows).client, db, () => START),
      ),
    );
    const again = reopen();
    again.exec('DROP TRIGGER disk_full');
    const source = scriptedSource(rows);
    await within(
      '腾出空间后续跑',
      syncStandards(source.client, again, () => START + 1000),
    );
    equal(existing(source.pages), [2, 3, 4], '第 2 页存到第 30 行时出错，续跑取的页');
  });
});

requirement('翻页期间源数据有增删时重新取；没取完整之前，查到的仍是上一批', async () => {
  const { syncStandards } = await loadSync();
  const { lastSyncedAt, listStandards } = await loadStore();
  const changes: [string, (rows: string[]) => void][] = [
    ['最前面新增一行', (rows) => rows.unshift(NEW_ROW)],
    ['第 1 页删掉一行', (rows) => rows.splice(10, 1)],
    [
      '最前面新增一行、最后删掉一行，总数不变',
      (rows) => {
        rows.unshift(NEW_ROW);
        rows.pop();
      },
    ],
  ];
  for (const [label, change] of changes) {
    await withStore(async (db) => {
      const source = scriptedSource(goodRows(170), (call) => {
        if (call === 3) change(source.rows);
      });
      await within(
        `取第 3 页之前，${label}`,
        syncStandards(source.client, db, () => START),
      );
      equal(
        listStandards(db).map(({ sourceId }) => sourceId),
        idsOf(source.rows),
        `取第 3 页之前，${label}，快照里的序号`,
      );
    });
  }
  await withStore(async (db) => {
    await syncStandards(scriptedSource(goodRows(120, 500)).client, db, () => START);
    const summary = () => ({
      rows: listStandards(db).length,
      amounts: [...new Set(listStandards(db).map((row) => row.nightlyLimitMinor))],
      syncedAt: lastSyncedAt(db),
    });
    const before = summary();
    equal(before, { rows: 120, amounts: [50_000], syncedAt: START }, '第一批取完后的快照');
    const next = goodRows(120, 650);
    const broken = scriptedSource(next, (_, page) => {
      if (page === 2) throw new Error('连接断开');
    });
    const later = START + 60_000;
    await outcomeOf(
      within(
        '第二批中途断开',
        syncStandards(broken.client, db, () => later),
      ),
    );
    equal(summary(), before, '第二批只取了一页就断开，这时查到的快照');
    await within(
      '第二批续跑',
      syncStandards(scriptedSource(next).client, db, () => later),
    );
    equal(summary(), { rows: 120, amounts: [65_000], syncedAt: later }, '第二批取完后的快照');
    // 每次取页都在变：不能发布，也不能没完没了地取
    const moving = scriptedSource(goodRows(120, 700), () => moving.rows.splice(10, 1));
    const outcome = await outcomeOf(
      within(
        '源数据一直在变',
        syncStandards(moving.client, db, () => later),
      ),
    );
    if ('value' in outcome) fail('源数据一直在变', '抛出错误', '同步返回了成功的报告');
    equal(summary().syncedAt, later, '源数据一直在变时，快照停在上一批');

    // 取完了，标记冲突的行时出错：不能先让查询方看到新的一批
    const latest = summary();
    db.exec(`CREATE TRIGGER disk_full BEFORE UPDATE OF reason ON source_row
      BEGIN SELECT RAISE(ABORT, '磁盘写满'); END`);
    const conflicting = goodRows(120, 800);
    conflicting.push('9002|城市2001|员工|900.00|2025-07-01||00042731|');
    const finished = await outcomeOf(
      within(
        '标记冲突的行时磁盘写满',
        syncStandards(scriptedSource(conflicting).client, db, () => later + 3_600_000),
      ),
    );
    if ('error' in finished) {
      equal(summary(), latest, '数据取完了，标记冲突的行时出错，这时查到的快照');
    }
  });
});
