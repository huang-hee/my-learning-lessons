export interface DecisionOption {
  name: string;
  reason: string;
}

/** 去掉加粗和代码标记，名字按看到的文字比 */
function plain(text: string): string {
  return text.replaceAll(/\*\*|`/g, '').trim();
}

/** 多行的理由合成一段，去掉下一层列表的标记 */
function joined(text: string): string {
  return text
    .split('\n')
    .map((line) => plain(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')))
    .filter(Boolean)
    .join('\n');
}

/** 名字和理由之间：冒号、破折号，或者两边有空格的连字符 */
const SEPARATOR = /\s*[：:—]+\s*|\s+[–-]{1,2}\s+/;

/** 列表里的一项。加粗的是名字；没有加粗时用冒号、破折号和理由分开。名字独占一行时，理由写在下一层列表 */
function listItem(item: string): DecisionOption {
  const [first = '', ...rest] = item.trim().split('\n');
  const bold = /^\*\*(.+?)[\s：:]*\*\*[\s：:，,—–-]*(.*)$/.exec(first);
  const at = SEPARATOR.exec(first);
  const [name, reason] =
    bold !== null
      ? [bold[1]!, bold[2]!]
      : at !== null
        ? [first.slice(0, at.index), first.slice(at.index + at[0].length)]
        : [first, ''];
  return { name: plain(name), reason: joined([reason, ...rest].join('\n')) };
}

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map(plain);
}

const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/;
const ASPECT = /^(?:好处|优点|优势|坏处|缺点|劣势|问题|代价|理由|原因|为什么|没选|结论)/;

/** 表格：一行一种做法，第一列是名字，前面有编号列时跳过。第一列是「好处」「代价」这些时，一列一种做法 */
function tableOptions(lines: readonly string[]): DecisionOption[] {
  let [header = [], ...rows] = lines.map(cells);
  if (rows.every(([first = '']) => /^\d+$/.test(first))) {
    header = header.slice(1);
    rows = rows.map((row) => row.slice(1));
  }
  if (rows.some(([first = '']) => ASPECT.test(first))) {
    rows = header.map((name, column) => [name, ...rows.map((row) => row[column] ?? '')]).slice(1);
  }
  return rows.map(([name = '', ...reasons]) => ({
    name,
    reason: reasons.filter(Boolean).join('；'),
  }));
}

const LIST_ITEM = /^(?:[-*+]|\d+[.)]) +/m;

/** 备选写成三级标题、列表或表格都认。列表和表格都有时，先出现的那个是备选 */
export function decisionOptions(body: string): DecisionOption[] {
  if (/^### +/m.test(body)) {
    return body
      .split(/^### +/m)
      .slice(1)
      .map((part) => {
        const [name = '', ...reason] = part.split('\n');
        return { name: plain(name), reason: reason.join('\n').trim() };
      });
  }
  const lines = body.split('\n');
  const rule = lines.findIndex(
    (line, index) => TABLE_RULE.test(line) && lines[index - 1]?.includes('|') === true,
  );
  const list = lines.findIndex((line) => LIST_ITEM.test(line));
  if (rule > 0 && (list === -1 || rule < list)) {
    const after = lines.slice(rule + 1);
    const end = after.findIndex((line) => !line.includes('|'));
    return tableOptions([lines[rule - 1]!, ...after.slice(0, end === -1 ? undefined : end)]);
  }
  return body.split(LIST_ITEM).slice(1).map(listItem);
}

const QUOTES = String.raw`[\s「『“"（(]*`;
/** 紧挨在名字前面的话 */
const REJECTED_BEFORE = new RegExp(
  String.raw`(?:(?:没有?|不|未|别)(?:再|会|想|能|必要|考虑|打算|直接)?(?:选择?|采用|用|是)|放弃|排除|淘汰|舍弃|弃用|而不是|而非|不像|代替|取代|替代|比起?|相比|对比)[了掉的：:]*${QUOTES}$`,
);
const CHOSEN_BEFORE = new RegExp(
  String.raw`(?:(?<![备候可])选|选择|选定|选中|选用|采用|采取|决定)[了用的是为：:]*${QUOTES}$`,
);
const USED_BEFORE = new RegExp(String.raw`(?:用|改成|改为|换成|定为)[了的是：:]*${QUOTES}$`);
/** 「如果选 A」只是假设 */
const SUPPOSED_BEFORE = /(?:如果|要是|假如|若是?|万一)[^，,。；;\n]*$/;
/** 紧跟在名字后面的话 */
const REJECTED_AFTER = /^[\s」』”")）]*(?:没有?选|不选|没有?被选|未选|被?放弃|被?排除|落选)/;
/** 「选 A 和 B」：后一个跟前一个一样 */
const COORDINATED = /^[\s」』”")）]*(?:和|与|跟|及|以及|或|或者|还是|、|\/|\+)[\s「『“"（(]*$/;

type Stance = 'chosen' | 'used' | 'rejected' | 'mentioned';

interface Mention {
  name: string;
  start: number;
  end: number;
  stance: Stance;
}

/** 空格和大小写不算差别 */
function comparable(text: string): string {
  return plain(text)
    .replaceAll(/[ \t]+/g, '')
    .toLowerCase();
}

/** 决定里依次提到了哪些备选。名字互相包含时按最长的算：写「SSE 加事件日志」不算提到「SSE」 */
function mentionsOf(decision: string, names: readonly string[]): Mention[] {
  const longestFirst = names
    .map((name) => ({ name, key: comparable(name) }))
    .filter(({ key }) => key !== '')
    .sort((a, b) => b.key.length - a.key.length);
  const mentions: Mention[] = [];
  for (let at = 0; at < decision.length; at += 1) {
    const found = longestFirst.find(({ key }) => decision.startsWith(key, at));
    if (found === undefined) continue;
    const end = at + found.key.length;
    const previous = mentions.at(-1);
    const before = decision.slice(previous?.end ?? 0, at);
    let stance: Stance = 'mentioned';
    if (previous !== undefined && COORDINATED.test(before)) stance = previous.stance;
    else if (SUPPOSED_BEFORE.test(before)) stance = 'mentioned';
    else if (REJECTED_BEFORE.test(before)) stance = 'rejected';
    else if (CHOSEN_BEFORE.test(before)) stance = 'chosen';
    else if (USED_BEFORE.test(before)) stance = 'used';
    if (REJECTED_AFTER.test(decision.slice(end))) stance = 'rejected';
    mentions.push({ name: found.name, start: at, end, stance });
    at = end - 1;
  }
  return mentions;
}

/**
 * 决定里选了哪一种，返回可能选中的名字，认得出时只有一个。
 * 只提到一种就是它。提到几种时，先看「选、采用、决定」后面跟的是哪一个，再看「用、改成」后面的，
 * 再去掉写着「不用、没选、比」的，最后看第一句是不是以一个名字开头、也只说到这一个
 */
export function chosenNames(text: string, options: readonly DecisionOption[]): string[] {
  const decision = comparable(text);
  const mentions = mentionsOf(
    decision,
    options.map(({ name }) => name),
  );
  const distinct = (items: readonly Mention[]) => [...new Set(items.map(({ name }) => name))];
  const all = distinct(mentions);
  if (all.length <= 1) return all;
  const rejected = new Set(
    mentions.filter(({ stance }) => stance === 'rejected').map(({ name }) => name),
  );
  for (const stance of ['chosen', 'used'] as const) {
    const found = distinct(mentions.filter((mention) => mention.stance === stance));
    // 「选 A。没选 B，因为选 B 会……」：说过没选的不算
    const kept = found.filter((name) => !rejected.has(name));
    if (found.length > 0) return kept.length > 0 ? kept : found;
  }
  const left = mentions.filter(({ name }) => !rejected.has(name));
  if (distinct(left).length === 1) return distinct(left);
  const firstEnd = /[。；;！!\n]/.exec(decision)?.index ?? decision.length;
  const inFirst = distinct(left.filter(({ start }) => start < firstEnd));
  const opening = left[0];
  if (
    opening !== undefined &&
    inFirst.length === 1 &&
    /^[「『“"]?$/.test(decision.slice(0, opening.start)) &&
    /^[」』”"]?(?:[，,。；;：:！!（(\n]|$)/.test(decision.slice(opening.end))
  ) {
    return inFirst;
  }
  return all;
}
