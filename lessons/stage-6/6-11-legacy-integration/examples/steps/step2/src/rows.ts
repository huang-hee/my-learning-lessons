import type { ParsedRow } from './types.ts';

// #region decode
/** 老系统的响应头写着 ISO-8859-1，实际是 GB18030，按实际的来 */
export function decodeBody(bytes: ArrayBuffer): string {
  return new TextDecoder('gb18030').decode(bytes);
}
// #endregion decode

// #region text
/** 全角字符换成半角，去掉首尾空白；三种表示「没有」的写法统一成 null */
function clean(raw: string): string | null {
  const text = raw.normalize('NFKC').trim();
  return text === '' || text === '-' || text === 'NULL' ? null : text;
}
// #endregion text

// #region amount
/** 和财务部确认过：没有超过 1 万元一晚的标准，超过的多半是把分当成元录入了 */
const MAX_LIMIT_MINOR = 1_000_000;

function readAmount(raw: string): number {
  const text = clean(raw);
  if (text === null) throw new Error('金额是空的');
  // 逗号只认千分位：6,50 可能是 650，也可能是 6.50，不猜
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text.replace(/元$/, ''));
  if (!match) throw new Error(`金额认不出：${raw}`);
  const [, yuan = '', fraction = ''] = match;
  // 拼成整数分，不经过小数乘法
  const minor = Number(yuan.replaceAll(',', '') + fraction.padEnd(2, '0'));
  if (minor <= 0 || minor > MAX_LIMIT_MINOR) throw new Error(`金额超出合理范围：${raw}`);
  return minor;
}
// #endregion amount

// #region date
/** 返回 YYYY-MM-DD；空值和 0000-00-00 返回 null */
function readDate(raw: string, label: string): string | null {
  const text = clean(raw);
  if (text === null || text === '0000-00-00') return null;
  const match =
    /^(\d{4})(\d{2})(\d{2})$/.exec(text) ?? /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text);
  if (!match) throw new Error(`${label}认不出：${raw}`);
  const [, year = '', month = '', day = ''] = match;
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  // 2 月 31 日会被 Date 顺延到 3 月，转回来对不上就是不存在的日期
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) {
    throw new Error(`${label}不存在：${raw}`);
  }
  return iso;
}
// #endregion date

// #region employee
/** 工号固定 8 位，经过电子表格的行丢了前导零，补回来 */
function readEmployee(raw: string): string | null {
  const text = clean(raw);
  if (text === null) return null;
  if (!/^\d{1,8}$/.test(text)) throw new Error(`维护人工号认不出：${raw}`);
  return text.padStart(8, '0');
}
// #endregion employee

// #region period
function required<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`${label}是空的`);
  return value;
}

/** 失效早于生效的行没有一天有效，是哪个日期填错了要问人 */
function readPeriod(sxrq: string, sfrq: string) {
  const effectiveFrom = required(readDate(sxrq, '生效日期'), '生效日期');
  const effectiveTo = readDate(sfrq, '失效日期');
  if (effectiveTo !== null && effectiveTo < effectiveFrom) {
    throw new Error(`失效日期 ${effectiveTo} 早于生效日期 ${effectiveFrom}`);
  }
  return { effectiveFrom, effectiveTo };
}
// #endregion period

// #region row
const COLUMNS = 8;

export function parseRow(line: string): ParsedRow {
  const fields = line.split('|');
  const [xh = '', csmc = '', zj = '', je = '', sxrq = '', sfrq = '', whr = ''] = fields;
  try {
    if (fields.length !== COLUMNS) {
      throw new Error(`应有 ${COLUMNS} 列，实际 ${fields.length} 列`);
    }
    return {
      ok: true,
      row: {
        sourceId: required(clean(xh), '序号'),
        city: required(clean(csmc), '城市名称'),
        grade: required(clean(zj), '职级'),
        nightlyLimitMinor: readAmount(je),
        ...readPeriod(sxrq, sfrq),
        maintainer: readEmployee(whr),
      },
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    // 序号写成 NULL 或 - 也是没有，交出空字符串，由 sync.ts 换成位置
    const sourceId = clean(xh) ?? '';
    return { ok: false, sourceId, city: clean(csmc), grade: clean(zj), reason };
  }
}
// #endregion row
