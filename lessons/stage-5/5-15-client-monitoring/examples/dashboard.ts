// 看板上的三个数怎么算：还原总量、75 分位、按版本的错误率。数据是编的，算法是真的。
//   node examples/dashboard.ts
import { sampled } from '../solution/src/diagnostics/sampling.ts';

type Visit = { id: string; release: string; lcp: number; failed: boolean };

// 2,000 次访问：每十次里有一次在很慢的网络上；旧版本约 1% 的访问出错，新版本 6%
const visits: Visit[] = Array.from({ length: 2000 }, (_, index) => ({
  id: `visit-${index}`,
  release: index % 4 === 0 ? '2.4.1' : '2.4.0',
  lcp: index % 10 === 0 ? 14_000 : 1200 + (index % 7) * 200,
  failed: [0, 1, 2, 4, 8].includes(index % 200),
}));

// region numbers
const RATE = 0.25;
const kept = visits.filter((visit) => sampled(visit.id, RATE));
console.log(
  `真实访问 ${visits.length} 次，抽中 ${kept.length} 次，还原成 ${kept.length / RATE} 次`,
);

const sorted = kept.map((visit) => visit.lcp).sort((left, right) => left - right);
const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
const p75 = sorted[Math.ceil(sorted.length * 0.75) - 1]!;
console.log(`最大内容绘制：平均 ${Math.round(mean)} ms，75 分位 ${p75} ms`);

for (const release of ['2.4.0', '2.4.1']) {
  // 错误没有抽样，访问数抽了样，分母要先还原
  const failed = visits.filter((visit) => visit.release === release && visit.failed).length;
  const total = kept.filter((visit) => visit.release === release).length / RATE;
  console.log(
    `版本 ${release}：${failed} 次访问出错，约 ${total} 次访问，错误率 ${((failed / total) * 100).toFixed(1)}%`,
  );
}
// endregion numbers
