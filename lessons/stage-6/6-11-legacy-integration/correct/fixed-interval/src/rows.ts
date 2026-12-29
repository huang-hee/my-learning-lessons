import type { LodgingStandard, ParsedRow } from './types.ts';

const decoder = new TextDecoder('gbk');
export const decodeBody = (bytes: ArrayBuffer) => decoder.decode(new Uint8Array(bytes));

const EMPTY = new Set(['', '-', 'NULL']);
const FULL_WIDTH = /[０-９．，]/g;

function normalize(raw: string): string {
  const half = raw.replace(FULL_WIDTH, (char) =>
    String.fromCharCode((char.codePointAt(0) ?? 0) - 0xfee0),
  );
  const text = half.trim();
  return EMPTY.has(text) ? '' : text;
}

function toDay(raw: string): string | undefined {
  const [, year, month, day] = /^(\d{4})[-/]?(\d{1,2})[-/]?(\d{1,2})$/.exec(raw) ?? [];
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const same = date.getUTCMonth() + 1 === Number(month) && date.getUTCDate() === Number(day);
  if (!year || !same) return undefined;
  return [year, month?.padStart(2, '0'), day?.padStart(2, '0')].join('-');
}

/** 逐项检查，把所有问题收在一起，而不是遇到第一个就抛出 */
export function parseRow(line: string): ParsedRow {
  const cells = line.split('|').map(normalize);
  const [sourceId = '', city = '', grade = '', amount = '', from = '', to = '', owner = ''] = cells;
  const problems: string[] = [];
  if (cells.length !== 8) problems.push(`列数是 ${cells.length}`);
  if (!sourceId || !city || !grade) problems.push('序号、城市、职级必须有值');

  const yuan = amount.replace(/元$/, '').replace(/(\d),(?=(\d{3})+(?!\d))/g, '$1');
  const minor = /^\d+(\.\d{1,2})?$/.test(yuan) ? Math.round(Number(yuan) * 100) : Number.NaN;
  if (!(minor > 0 && minor <= 1_000_000)) problems.push(`金额不可用：${amount || '空'}`);

  const effectiveFrom = toDay(from);
  if (!effectiveFrom) problems.push(`生效日期不可用：${from || '空'}`);
  const openEnded = to === '' || to === '0000-00-00';
  const effectiveTo = openEnded ? null : toDay(to);
  if (effectiveTo === undefined) problems.push(`失效日期不可用：${to}`);
  if (effectiveFrom && effectiveTo && effectiveFrom > effectiveTo) {
    problems.push(`生效日期 ${effectiveFrom} 在失效日期 ${effectiveTo} 之后`);
  }
  if (owner && !/^\d{1,8}$/.test(owner)) problems.push(`工号不可用：${owner}`);

  if (problems.length > 0 || !effectiveFrom || effectiveTo === undefined) {
    const reason = problems.join('；');
    return { ok: false, sourceId, city: city || null, grade: grade || null, reason };
  }
  const row: LodgingStandard = {
    sourceId,
    city,
    grade,
    nightlyLimitMinor: minor,
    effectiveFrom,
    effectiveTo,
    maintainer: owner ? owner.padStart(8, '0') : null,
  };
  return { ok: true, row };
}
