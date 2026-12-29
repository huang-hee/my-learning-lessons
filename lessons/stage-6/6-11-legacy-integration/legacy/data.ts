/**
 * 老系统「差旅住宿标准维护」里的数据，全部是合成的，每次生成都一样。
 *
 * 八列：XH 序号｜CSMC 城市名称｜ZJ 职级｜JE 金额｜SXRQ 生效日期｜SFRQ 失效日期｜WHR 维护人｜BZ 备注
 */
const CITIES = [
  ['北京', 700],
  ['上海', 650],
  ['广州', 600],
  ['深圳', 650],
  ['杭州', 550],
  ['南京', 500],
  ['苏州', 500],
  ['成都', 480],
  ['重庆', 450],
  ['武汉', 450],
  ['西安', 420],
  ['长沙', 420],
  ['天津', 480],
  ['青岛', 460],
  ['厦门', 500],
  ['福州', 430],
  ['郑州', 400],
  ['合肥', 400],
  ['济南', 420],
  ['沈阳', 400],
  ['大连', 430],
  ['昆明', 400],
  ['贵阳', 380],
  ['南宁', 380],
  ['海口', 450],
  ['哈尔滨', 380],
  ['长春', 370],
] as const;
const GRADES = [
  ['员工', 0],
  ['经理', 150],
  ['总监', 400],
] as const;

const toFullWidth = (text: string) =>
  text.replace(/\d/g, (digit) => String.fromCharCode(digit.charCodeAt(0) + 0xfee0));

/** 二十年里换过几拨录入的人：同一个意思有好几种写法 */
const AMOUNTS: ((yuan: number) => string)[] = [
  (yuan) => `${yuan}.00`,
  (yuan) => `${yuan}元`,
  (yuan) => toFullWidth(String(yuan)),
  (yuan) => String(yuan),
  (yuan) => (yuan >= 1000 ? `1,${String(yuan - 1000).padStart(3, '0')}.00` : ` ${yuan}.0 `),
];
const DATES: ((year: number, month: number, day: number) => string)[] = [
  (y, m, d) => `${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`,
  (y, m, d) => `${y}/${m}/${d}`,
  (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
];
const OPEN_ENDED = ['0000-00-00', '', 'NULL', '-'];
const MAINTAINERS = ['00042731', '42731', '00010586', '10586', ''];

const pick = <T>(items: readonly T[], index: number) => items[index % items.length] as T;

/** 不能直接用的行，编号固定，方便课文和判题对照 */
const BROKEN: readonly string[] = [
  '1163|成都|经理|65000|20250701|0000-00-00|00042731|',
  '1164|重庆|总监|面议|20250701|0000-00-00|00042731|',
  '1165|武汉|经理|600|0000-00-00|0000-00-00|42731|',
  '1166|西安|经理|570|20250231|0000-00-00|00010586|',
  '1167|厦门|员工|500|20250701||42731|含早|不含停车',
  '1168|NULL|员工|430|20250701|-|10586|城市待补',
  '1169|青岛|员工|-|2025/7/1||00042731|',
  '1170|大连|员工|430|20250701|0000-00-00|zhangwei|',
  '1171|昆明|员工|400|20250701|0000-00-00|00042731|',
  '1172|昆明|员工|420|2025-07-01|0000-00-00|00010586|八月补录',
];

/** 这些「城市 + 职级」的现行标准只出现在上面的坏行里 */
const REPLACED = new Set([
  '成都经理',
  '重庆总监',
  '武汉经理',
  '西安经理',
  '厦门员工',
  '青岛员工',
  '大连员工',
  '昆明员工',
]);

/** 按序号从大到小排列：新录入的在最前面，和老系统页面上看到的一样 */
export function legacyRows(): string[] {
  const rows: string[] = [];
  let id = 1000;
  for (const [cityIndex, [city, base]] of CITIES.entries()) {
    for (const [gradeIndex, [grade, extra]] of GRADES.entries()) {
      const key = cityIndex * GRADES.length + gradeIndex;
      const maintainer = pick(MAINTAINERS, key);
      id += 1;
      const old = pick(AMOUNTS, key)(base + extra - 150);
      const oldFrom = pick(DATES, key)(2024, 1, 1);
      const oldTo = pick(DATES, key + 1)(2025, 6, 30);
      rows.push(`${id}|${city}|${grade}|${old}|${oldFrom}|${oldTo}|${maintainer}|`);
      if (REPLACED.has(`${city}${grade}`)) continue;
      id += 1;
      const now = pick(AMOUNTS, key + 2)(base + extra);
      const from = pick(DATES, key + 2)(2025, 7, 1);
      // 「東」的第二个字节是 0x7C，和分隔符 | 相同
      const note = city === '上海' ? '協議酒店：東華賓館' : '';
      rows.push(
        `${id}|${city}|${grade}|${now}|${from}|${pick(OPEN_ENDED, key)}|${maintainer}|${note}`,
      );
    }
  }
  return [...rows, ...BROKEN].reverse();
}
