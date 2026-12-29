// 案例 A：价值是一道乘法。每次只动一个数，看哪个数最能左右结果

// #region value
interface Factor {
  name: string;
  value: number;
  low: number;
  high: number;
  source: string;
}

const factors: Factor[] = [
  { name: '每周件数', value: 40, low: 34, high: 46, source: 'M7，登记表数出来的一周' },
  { name: '每件分钟', value: 6, low: 5, high: 7, source: 'M8，掐表 5 条的中位数' },
  { name: '可省比例', value: 0.5, low: 0.2, high: 0.7, source: '假设，没有试过' },
];

const hours = (values: number[]) => values.reduce((product, value) => product * value, 1) / 60;
const base = factors.map((factor) => factor.value);

console.log(`基准：${base.join(' × ')} ÷ 60 = 每周 ${hours(base).toFixed(1)} 小时`);
for (const [index, factor] of factors.entries()) {
  const low = hours(base.with(index, factor.low));
  const high = hours(base.with(index, factor.high));
  console.log(
    `只动${factor.name}（${factor.low}～${factor.high}）：${low.toFixed(1)}～${high.toFixed(1)} 小时，` +
      `相差 ${(high - low).toFixed(1)}。来源：${factor.source}`,
  );
}
// #endregion value

// #region headcount
const everything = hours([40, 6, 1]);
console.log(
  `就算全部省掉：每周 ${everything.toFixed(1)} 小时，约 ${(everything / 40).toFixed(2)} 个人`,
);
// #endregion headcount
