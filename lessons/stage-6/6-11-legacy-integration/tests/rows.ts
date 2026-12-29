import { encodeGb18030 } from '../legacy/gb18030.ts';
import type { LodgingStandard, ParsedRow } from '../solution/src/types.ts';
import { equal, fail, loadRows, requirement, show } from './support.ts';

const NOTE = '協議酒店：東華賓館';
const line = (je: string, sxrq = '20250701', sfrq = '', whr = '00042731', csmc = '上海') =>
  `1010|${csmc}|经理|${je}|${sxrq}|${sfrq}|${whr}|`;

/** 应该能收下的一行，返回其中一个字段 */
function accepted<K extends keyof LodgingStandard>(
  parsed: ParsedRow,
  field: K,
  raw: string,
): LodgingStandard[K] {
  if (!parsed.ok) fail(`这一行应该收下：${raw}`, '返回 ok: true 和一条标准', show(parsed));
  return parsed.row[field];
}

function rejected(parsed: ParsedRow, raw: string, why: string): void {
  if (parsed.ok)
    fail(`${why}，这一行却被收下了：${raw}`, '返回 ok: false 和原因', show(parsed.row));
  if (typeof parsed.reason !== 'string' || parsed.reason.trim() === '') {
    fail(`隔离的行没有写原因：${raw}`, 'reason 说明哪里不对', show(parsed));
  }
  equal(parsed.sourceId, '1010', `隔离的行要带着序号，方便回老系统里找：${raw}`);
}

requirement('按 GB18030 解码：中文原样还原，字节里带 0x7C 的字不会多切出一列', async () => {
  const { decodeBody, parseRow } = await loadRows();
  const raw = `1010|上海|经理|８００元|20250701||00042731|${NOTE}`;
  const text = decodeBody(encodeGb18030(raw).slice().buffer);
  equal(text, raw, '解码老系统返回的一行字节');
  const parsed = parseRow(text);
  equal(accepted(parsed, 'city', raw), '上海', '「東」的第二个字节和分隔符 | 相同，要先解码再切列');
  equal(accepted(parsed, 'nightlyLimitMinor', raw), 80_000, '全角数字的金额');
});

requirement(
  '金额统一成整数分：650.00、650元、全角６５０ 相同，认不出或超过 1 万元的隔离',
  async () => {
    const { parseRow } = await loadRows();
    for (const [raw, expected] of [
      ['650.00', 65_000],
      ['650元', 65_000],
      ['６５０', 65_000],
      [' 650.0 ', 65_000],
      ['1,050.00', 105_000],
      ['512.30', 51_230],
      ['10000', 1_000_000],
    ] as const) {
      const actual = accepted(parseRow(line(raw)), 'nightlyLimitMinor', line(raw));
      equal(actual, expected, `金额「${raw}」换算成分`);
    }
    for (const raw of ['面议', '', 'NULL', '-', '0', '-650', '6 50', '6,50', '650.123', '65000']) {
      rejected(parseRow(line(raw)), line(raw), `金额「${raw}」不能用`);
    }
  },
);

requirement(
  '日期、工号和空值归一：三种日期写法得到同一天，不存在的日期隔离，工号补足 8 位',
  async () => {
    const { parseRow } = await loadRows();
    for (const raw of ['20250701', '2025/7/1', '2025-07-01']) {
      const actual = accepted(parseRow(line('650', raw)), 'effectiveFrom', line('650', raw));
      equal(actual, '2025-07-01', `生效日期「${raw}」`);
    }
    for (const raw of ['20250231', '2025-13-01', '0000-00-00', '', '下个月']) {
      rejected(parseRow(line('650', raw)), line('650', raw), `生效日期「${raw}」不能用`);
    }
    for (const raw of ['0000-00-00', '', 'NULL', '-']) {
      const row = line('650', '20250701', raw);
      equal(accepted(parseRow(row), 'effectiveTo', row), null, `失效日期「${raw}」表示一直有效`);
    }
    const oneDay = line('650', '20250701', '20250701');
    equal(accepted(parseRow(oneDay), 'effectiveTo', oneDay), '2025-07-01', '只有一天有效的行');
    const upsideDown = line('650', '20250701', '20240630');
    rejected(parseRow(upsideDown), upsideDown, '失效日期早于生效日期');
    for (const [raw, expected] of [
      ['00042731', '00042731'],
      ['42731', '00042731'],
      ['', null],
    ] as const) {
      const row = line('650', '20250701', '', raw);
      equal(accepted(parseRow(row), 'maintainer', row), expected, `维护人工号「${raw}」`);
    }
    const unknown = line('650', '20250701', '', 'zhangwei');
    rejected(parseRow(unknown), unknown, '维护人不是工号');
    const noCity = line('650', '20250701', '', '00042731', 'NULL');
    rejected(parseRow(noCity), noCity, '城市是空的');
    const extra = `${line('650')}含早|不含停车`;
    rejected(parseRow(extra), extra, '多出一列，分不清哪一列是什么');
  },
);
