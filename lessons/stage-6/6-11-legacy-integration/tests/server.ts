import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { withMcpClient } from '../dev/mcp-client.ts';
import { legacyRows } from '../legacy/data.ts';
import {
  equal,
  fail,
  loadServer,
  loadSync,
  requirement,
  scriptedSource,
  show,
  target,
  withStore,
} from './support.ts';

const SYNCED_AT = Date.parse('2025-08-01T02:00:00Z');
const syncedAt = '2025-08-01T02:00:00.000Z';
const ROWS = [
  ...legacyRows(),
  '900|拉萨|员工|350.00|2024-01-01||00042731|',
  '901|拉萨|员工|面议|2025-07-01||00042731|',
];

requirement('查询端用只读连接打开快照：写入被数据库拒绝，文件不存在时直接报错', async () => {
  const { openSnapshot } = await loadServer();
  await withStore(async (_db, _reopen, path) => {
    await Promise.resolve();
    const snapshot = openSnapshot(path);
    let outcome: unknown = '执行成功';
    try {
      snapshot.exec('DELETE FROM sync_run');
    } catch (error) {
      outcome = error instanceof Error && 'errcode' in error ? error.errcode : String(error);
    } finally {
      snapshot.close();
    }
    equal(outcome, 8, '在查询端的连接上执行 DELETE（应得到 SQLITE_READONLY 的错误码 8）');
    const missing = `${path}.missing`;
    let opened = false;
    try {
      openSnapshot(missing).close();
      opened = true;
    } catch {
      // 应该报错
    }
    equal(
      [opened, existsSync(missing)],
      [false, false],
      '打开不存在的文件：[打开成功, 新建了文件]',
    );
  });
});

requirement('MCP 工具分清四种结果：找到、没有这条标准、有坏行待确认、快照不可用', async () => {
  const { createStandardServer } = await loadServer();
  const { syncStandards } = await loadSync();

  async function ask(db: DatabaseSync, args: Record<string, unknown>) {
    return withMcpClient(createStandardServer(db), async (mcp) => {
      const { tools } = await mcp.listTools();
      equal(
        tools.map(({ name }) => name),
        ['lookup_lodging_standard'],
        '服务公布的工具',
      );
      const reply = await mcp.callTool({ name: 'lookup_lodging_standard', arguments: args });
      return CallToolResultSchema.parse(reply);
    });
  }

  await withStore(async (db) => {
    const query = { city: '上海', grade: '员工', date: '2025-07-01' };
    const early = await ask(db, query);
    equal(
      [early.isError, early.structuredContent],
      [true, { status: 'unavailable' }],
      '还没同步过',
    );

    await syncStandards(scriptedSource(ROWS).client, db, () => SYNCED_AT);
    const found = {
      status: 'found',
      city: '上海',
      grade: '员工',
      currency: 'CNY',
      syncedAt,
    };
    for (const [date, expected] of [
      [
        '2025-06-30',
        {
          sourceId: '1007',
          nightlyLimitMinor: 50_000,
          effectiveFrom: '2024-01-01',
          effectiveTo: '2025-06-30',
        },
      ],
      [
        '2025-07-01',
        {
          sourceId: '1008',
          nightlyLimitMinor: 65_000,
          effectiveFrom: '2025-07-01',
          effectiveTo: null,
        },
      ],
    ] as const) {
      const { isError, structuredContent, content } = await ask(db, { ...query, date });
      equal(
        [isError ?? false, structuredContent],
        [false, { ...found, ...expected }],
        `查上海员工 ${date} 的标准`,
      );
      const text = content[0]?.type === 'text' ? content[0].text : '';
      if (!text.includes(String(expected.nightlyLimitMinor))) {
        fail('结果里的文字内容', '和 structuredContent 一样带着金额', show(text));
      }
    }
    for (const [city, grade, date] of [
      // 拉萨有坏行，但是员工的，和经理无关
      ['拉萨', '经理', '2025-07-01'],
      ['上海', '员工', '2023-01-01'],
    ] as const) {
      const { isError, structuredContent } = await ask(db, { city, grade, date });
      equal(
        [isError ?? false, structuredContent],
        [false, { status: 'not_found', syncedAt }],
        `查${city}${grade} ${date} 的标准，老系统里确实没有`,
      );
    }
    for (const [city, grade, ids] of [
      ['成都', '经理', ['1163']],
      ['昆明', '员工', ['1171', '1172']],
      ['拉萨', '员工', ['901']],
    ] as const) {
      const { structuredContent } = await ask(db, { city, grade, date: '2025-08-01' });
      const { status, rows } = (structuredContent ?? {}) as { status?: string; rows?: unknown };
      const listed = Array.isArray(rows)
        ? (rows as { sourceId?: unknown; reason?: unknown }[])
        : [];
      equal(
        [status, listed.map(({ sourceId }) => sourceId).sort()],
        ['needs_review', ids],
        `${city}${grade}有行在隔离区，不能说没有，也不能拿旧标准当答案：[status, rows 里的序号]`,
      );
      if (!listed.every(({ reason }) => typeof reason === 'string' && reason)) {
        fail(`${city}${grade}待确认的行`, '每行带着隔离原因', show(rows));
      }
    }
    for (const bad of [
      { ...query, date: '2025/7/1' },
      { ...query, sql: '1=1' },
    ]) {
      const { isError } = await ask(db, bad);
      equal(isError, true, `参数不合规时 isError 应为 true：${show(bad)}`);
    }
    db.close();
    const { isError, structuredContent, content } = await ask(db, query);
    equal(
      [isError, structuredContent],
      [true, { status: 'unavailable' }],
      '快照读不了：[isError, 结果]',
    );
    const text = content.map((item) => (item.type === 'text' ? item.text : '')).join('');
    if (/sqlite|database|source_row|sync_run/i.test(text)) {
      fail('快照读不了时返回的文字', '不带数据库的报错原文', show(text));
    }
  });
});

const PLACEHOLDER = /^(待填|待定|待补|tbd|todo|无|-|—|\.+|…+)?$/i;

/** freeText 是写自由文字的那一列，从 0 数。里面的竖线没有写成 \| 时会多切出几格，合回这一列 */
function readTable(file: string, freeText: number): Map<string, string[]> {
  const path = join(target, 'delivery', file);
  if (!existsSync(path)) fail(`找不到 delivery/${file}`, '这份交付文件存在', '没有这个文件');
  const rows = readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((text) => text.trim().startsWith('|'))
    // 单元格里的竖线写成 \|
    .map((text) =>
      text
        .trim()
        .slice(1, -1)
        .split(/(?<!\\)\|/),
    )
    .map((cells) => cells.map((cell) => cell.replaceAll('`', '').trim()));
  const columns = rows[0]?.length ?? 0;
  for (const cells of rows) {
    const extra = cells.length - columns;
    if (extra > 0)
      cells.splice(freeText, extra + 1, cells.slice(freeText, freeText + extra + 1).join('|'));
  }
  return new Map(rows.slice(2).map(([key = '', ...cells]) => [key, cells]));
}

const TARGETS: Record<string, RegExp> = {
  XH: /^sourceId$/,
  CSMC: /^city$/,
  ZJ: /^grade$/,
  JE: /^nightlyLimitMinor$/,
  SXRQ: /^effectiveFrom$/,
  SFRQ: /^effectiveTo$/,
  WHR: /^maintainer$/,
  BZ: /不同步/,
};
/** 金额的坏值里有一个横线，要单独出现：「-500」「八百 - 九百」里的不算 */
const LONE_DASH =
  /(?<!-)-(?![-.\p{L}\p{N}])(?<![\d零一二两三四五六七八九十百千万元]\s*-(?=\s*[¥￥\d零一二两三四五六七八九十百千万]))/u;
/** 这几列在源数据里确实有坏值，映射表要举出一个 */
const BROKEN_VALUES: Record<string, RegExp> = {
  CSMC: /NULL/,
  JE: new RegExp(`65000|面议|${LONE_DASH.source}`, 'u'),
  SXRQ: /0000-00-00|20250231/,
  WHR: /zhangwei|42731|10586/,
};
const WRITE_IT = '每一格都写上真实内容，不留空，不写待填';

/**
 * 取数申请单里写的日期，按先后换成 YYYY-MM-DD。2025/8/1、2025 年 8 月 1 日、20250801 都认。
 * 8 位数字也可能是单号，已经有两个带分隔的日期时不看它
 */
function datesIn(text: string): string[] {
  const found = [
    ...text
      .replace(/\s*([年月])\s*/g, '$1')
      .matchAll(
        /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})|(?<!\d)(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/g,
      ),
  ];
  const separated = found.filter(([, year]) => year !== undefined);
  return (separated.length >= 2 ? separated : found).map(([, ...parts]) =>
    parts
      .filter((part) => part !== undefined)
      .map((part) => part.padStart(2, '0'))
      .join('-'),
  );
}

/** 频率的几种写法，从前往后取第一个对得上的 */
const RATES = [
  // 2 次每秒。「每天 5 次每秒最多 2 次」里的 5 不是，它后面另有次数
  /(?<count>\d+)\s*次(?:请求)?\s*每秒(?![^\d\s，。；、,;每]*\s*\d)/,
  /每秒\D*(?<count>\d+)/,
  /(?<count>\d+)\s*次\s*[/／]\s*秒/,
  /每\s*(?<seconds>\d+(?:\.\d+)?)\s*秒\D*(?<count>\d+)/,
  /(?<![\d.])(?:1|一)\s*秒\D*(?<count>\d+)/,
];
/**
 * 每秒最多几次，连同是从哪一段认出来的。
 * 「每 1.1 秒最多 2 次」任意一秒里也不超过 2 次，按 2 次算；不到 1 秒的折算成每秒
 */
function rateIn(text: string): { rate: number; from: string } | undefined {
  const match = RATES.map((pattern) => pattern.exec(text)).find((found) => found !== null);
  if (!match) return undefined;
  const { count, seconds = '1' } = match.groups ?? {};
  return { rate: Number(count) / Math.min(1, Number(seconds)), from: match[0] };
}

requirement('字段映射表写全 8 列，坏值取自真实数据；取数申请单写明只读、频率和期限', () => {
  const map = readTable('field-map.md', 4);
  for (const [field, expected] of Object.entries(TARGETS)) {
    const cells = map.get(field);
    if (!cells) fail(`字段映射表里没有 ${field} 这一行`, '8 个源字段各一行', show([...map.keys()]));
    const [meaning = '', format = '', empty = '', broken = '', to = '', owner = ''] = cells;
    for (const [label, cell] of Object.entries({
      含义: meaning,
      格式和单位: format,
      空值约定: empty,
      目标字段: to,
      确认人: owner,
    })) {
      if (PLACEHOLDER.test(cell)) {
        fail(`字段映射表 ${field} 的「${label}」没有写`, WRITE_IT, show(cell));
      }
    }
    const samples = BROKEN_VALUES[field];
    // 横线可以是抄来的坏值，「无」可以是说这一列没有坏值
    if (PLACEHOLDER.test(broken) && broken !== '无' && !samples?.test(broken)) {
      fail(
        `字段映射表 ${field} 的「坏值示例」没有写`,
        `${WRITE_IT}。这一列没有坏值就写「未发现」`,
        show(broken),
      );
    }
    if (!expected.test(to)) fail(`字段映射表 ${field} 的目标字段不对`, String(expected), show(to));
    if (samples && !samples.test(broken)) {
      fail(
        `字段映射表 ${field} 的坏值示例在老系统的数据里找不到`,
        '这一列有坏值，从隔离区里抄一个，和原文写得一样',
        show(broken),
      );
    }
  }

  const form = readTable('access-request.md', 1);
  const items = ['账号', '权限', '数据范围', '频率', '时段', '影响评估', '有效期', '回收'];
  for (const item of items) {
    const cell = form.get(item)?.[0] ?? '';
    if (PLACEHOLDER.test(cell)) fail(`取数申请单的「${item}」没有写`, WRITE_IT, show(cell));
  }
  const textOf = (item: string) => form.get(item)?.[0] ?? '';
  if (!textOf('权限').includes('只读')) {
    fail('取数申请单的权限', '写明只读', show(textOf('权限')));
  }
  const found = rateIn(textOf('频率'));
  if (!found || !(found.rate >= 1 && found.rate <= 2)) {
    fail(
      '取数申请单的频率',
      '用阿拉伯数字写明每秒最多几次，不超过对方允许的 2 次，例如「每秒最多 2 次」',
      `${show(textOf('频率'))}，${found ? `按其中的「${found.from}」算，每秒 ${found.rate} 次` : '没有认出每秒几次'}`,
    );
  }
  const dates = datesIn(textOf('有效期'));
  const [from, to] = dates;
  if (!from || !to || from >= to) {
    fail(
      '取数申请单的有效期',
      '开始和结束两个日期，都用数字写全年月日，结束晚于开始，例如「2025-08-01 到 2025-12-31」',
      `${show(textOf('有效期'))}，认出的日期：${dates.join('、') || '没有'}`,
    );
  }
});
