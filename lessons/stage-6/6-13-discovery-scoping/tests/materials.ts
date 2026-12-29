import { readdirSync, readFileSync } from 'node:fs';
import { parseTickets, type Ticket } from '../solution/src/tickets.ts';

/** 判题用课程目录里的原始材料，不读学习者的那份：材料是证据，不该跟着结论改 */
const materials = new URL('../starter/materials/', import.meta.url);

export const people = ['沈国平', '周敏', '陈立', '吴建军', '何晓', '林悦', '方琴'];

export function tickets(): Ticket[] {
  return parseTickets(readFileSync(new URL('tickets.tsv', materials), 'utf8'));
}

let cached: Map<string, string[]> | undefined;

/** 每份材料里能当证据的段落：访谈取受访者的回答，邮件取正文 */
export function answers(): Map<string, string[]> {
  cached ??= new Map(
    readdirSync(materials)
      .filter((name) => name.endsWith('.md'))
      .sort()
      .map((name) => {
        const source = name.split('-')[0]!;
        const lines = readFileSync(new URL(name, materials), 'utf8').split(/\r?\n/u);
        const usable =
          source === 'MAIL'
            ? lines.filter((line) => line !== '' && !/^[#-]/u.test(line))
            : lines.filter((line) => line.startsWith('答：')).map((line) => line.slice(2));
        return [source, usable];
      }),
  );
  return cached;
}

/** 从 tickets.tsv 手工数出来的结果，不由被测的 measure 计算 */
export const truth = {
  excluded: { outOfWindow: ['R-0601', 'R-0602', 'R-0640'], tests: ['R-0607', 'R-0625'] },
  duplicates: { count: 5, of: 35 },
  followUp: { count: 22, of: 30 },
  followUpMinutes: { median: 12, counted: 20, missing: 2 },
};

type Passage = readonly [source: string, text: string];

/** 判题要认的几处说法。引用只要落在其中一段里就算，截取多长、从哪里截都可以 */
export const said = {
  /** 「一半以上」：主管听下面的人说，区域经理又听主管说 */
  half: [
    ['MAIL', '我听下面的人说，一半以上都是重复报修'],
    ['V4', '差不多吧，听沈总说过，一半以上。'],
  ],
  /** 处理重复报修的人说实际有多少、记在哪里 */
  merged: [
    [
      'V2',
      '重复的有，没那么夸张。同一件事发两遍的，我会挂到原来那张单上，导出表里能看见关联工单。',
    ],
  ],
  fourHours: [['V2', '合同写的是四小时到场，我一直按四小时催的。']],
  eightHours: [
    ['V3', '我们签的是八小时到场。四小时那是去年的老合同，今年续约改过了。'],
    ['V3', '我以为他们知道。每次催四小时，我还纳闷呢。'],
  ],
  photoLimit: [
    ['V5', '照片现在不行。门店照片会拍到顾客和员工的脸，没有打码的照片不能送到公司外面的模型。'],
    ['V5', '可以谈，但打码方案要单独评审。排队加评审，最快四周，我不能给你口头放行。'],
  ],
  moneyLimit: [
    ['V6', '不行。结算单必须两个人签，系统不能代签，这是审计定的规矩，沈总也改不了。'],
    ['V6', '付款那一步不能碰。'],
  ],
  dispatchLimit: [
    ['V2', '别。派错了，门店骂的是我。它可以先把缺的东西问齐、给我个建议，派之前得让我点一下。'],
    ['V5', '试点账号给只读的就够了。谁要写权限，让他来找我说清楚写什么。'],
  ],
  textAllowed: [
    ['V5', '报修文字可以，走公司的模型网关，网关上个月刚过了评审。手机号要先去掉。'],
    ['V5', '试点账号给只读的就够了。'],
  ],
  reconcileAllowed: [['V6', '要是能把工单号和发票对好列出来，差异标红，我来看，这个可以。']],
} satisfies Record<string, readonly Passage[]>;

export const flat = (text: string) => text.replace(/\s+/gu, '');

/** 引用和其中一段至少重合 4 个字 */
export function cites(
  row: { source: string; quote: string } | undefined,
  passages: readonly Passage[],
): boolean {
  if (row === undefined) return false;
  const quote = flat(row.quote);
  return passages.some(([source, text]) => {
    if (source !== row.source) return false;
    return (answers().get(source) ?? []).some((line) => {
      const [from, start] = [flat(line).indexOf(quote), flat(line).indexOf(flat(text))];
      if (from < 0 || start < 0) return false;
      const overlap =
        Math.min(from + quote.length, start + flat(text).length) - Math.max(from, start);
      return overlap >= 4;
    });
  });
}

/** 访谈里说到的每件用时，单位分钟。about 是这段时间花在哪类工单上 */
interface Spoken {
  said: string;
  low: number;
  high: number;
  about?: 'followUp';
}

/** 「十来分钟」按 10 到 15 算 */
const spoken: Spoken[] = [
  { said: '十来分钟', low: 10, high: 15, about: 'followUp' },
  { said: '两分钟', low: 2, high: 2 },
];

export const spokenMinutes = (quote: string) =>
  spoken.find((each) => flat(quote).includes(each.said));
