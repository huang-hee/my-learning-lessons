// 指标：计数器、仪表、直方图，按 Prometheus 文本格式输出。只在内存里累加，由监控系统定时来读 /metrics。

// region types
/** 标签：同一个指标按标签值分成多条时间序列，每种取值组合一条 */
export type Labels = Readonly<Record<string, string>>;

export interface Counter {
  /** 只增不减；value 默认 1 */
  inc(labels?: Labels, value?: number): void;
}

export interface Gauge {
  /** 可增可减的当前值，比如事件循环延迟、在途请求数 */
  set(value: number, labels?: Labels): void;
}

export interface Histogram {
  observe(value: number, labels?: Labels): void;
  /** 从分桶估算分位数，q 在 0～1 之间，0.95 就是 P95；还没有样本时返回 NaN */
  quantile(q: number, labels?: Labels): number;
}

export interface Registry {
  counter(name: string, help: string): Counter;
  gauge(name: string, help: string): Gauge;
  /** buckets 是各个桶的上界，从小到大；最后自动加一个 +Inf 桶 */
  histogram(name: string, help: string, buckets: readonly number[]): Histogram;
  /** Prometheus 文本格式，/metrics 直接返回它 */
  render(): string;
}
// endregion types

// region format
/** 标签按名字排序后拼成 {a="1",b="2"}：同样的标签不管传入顺序如何，都是同一条序列 */
function labelText(labels: Labels, extra?: readonly [string, string]): string {
  const pairs = Object.entries(labels).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (extra !== undefined) pairs.push([extra[0], extra[1]]);
  if (pairs.length === 0) return '';
  return `{${pairs.map(([name, value]) => `${name}="${escapeLabelValue(value)}"`).join(',')}}`;
}

/** 标签值里的反斜杠、双引号、换行要转义，否则监控系统解析不了这一行 */
function escapeLabelValue(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n');
}

function formatNumber(value: number): string {
  if (value === Infinity) return '+Inf';
  if (value === -Infinity) return '-Inf';
  return String(value);
}

function header(name: string, help: string, type: string): string[] {
  const escapedHelp = help.replaceAll('\\', '\\\\').replaceAll('\n', '\\n');
  return [`# HELP ${name} ${escapedHelp}`, `# TYPE ${name} ${type}`];
}
// endregion format

interface Family {
  readonly type: 'counter' | 'gauge' | 'histogram';
  readonly metric: Counter | Gauge | Histogram;
  render(): string[];
}

// region counter
function createCounter(name: string, help: string): Family & { metric: Counter } {
  const values = new Map<string, number>(); // 标签文本 → 累计值
  return {
    type: 'counter',
    metric: {
      inc(labels = {}, value = 1) {
        if (value < 0) throw new RangeError(`计数器 ${name} 只能增加，收到 ${value}`);
        const key = labelText(labels);
        values.set(key, (values.get(key) ?? 0) + value);
      },
    },
    render: () => [
      ...header(name, help, 'counter'),
      ...[...values].map(([key, value]) => `${name}${key} ${formatNumber(value)}`),
    ],
  };
}
// endregion counter

// region gauge
function createGauge(name: string, help: string): Family & { metric: Gauge } {
  const values = new Map<string, number>();
  return {
    type: 'gauge',
    metric: {
      set(value, labels = {}) {
        values.set(labelText(labels), value);
      },
    },
    render: () => [
      ...header(name, help, 'gauge'),
      ...[...values].map(([key, value]) => `${name}${key} ${formatNumber(value)}`),
    ],
  };
}
// endregion gauge

// region histogram-series
/** 一条序列（一种标签组合）的分桶计数 */
interface Series {
  readonly labels: Labels;
  /** 每个桶各自落进了几个样本（不累计），最后一个是 +Inf 桶 */
  readonly counts: number[];
  sum: number;
  count: number;
}

function observeInto(series: Series, buckets: readonly number[], value: number): void {
  // le 是「小于等于」：值正好等于上界时落在这个桶里；比所有上界都大就落进 +Inf 桶
  const index = buckets.findIndex((bound) => value <= bound);
  series.counts[index === -1 ? buckets.length : index]! += 1;
  series.sum += value;
  series.count += 1;
}
// endregion histogram-series

// region quantile
/** 和 Prometheus 的 histogram_quantile 同一个算法：先找到排名落在哪个桶，再在桶里按均匀分布插值 */
function estimateQuantile(series: Series, buckets: readonly number[], q: number): number {
  if (series.count === 0) return NaN;
  if (q < 0) return -Infinity;
  if (q > 1) return Infinity;
  const rank = q * series.count; // P95 就是排在第 count × 0.95 位的那个样本
  let before = 0; // 前面各桶累计的样本数
  for (let i = 0; i < buckets.length; i += 1) {
    const inBucket = series.counts[i]!;
    if (before + inBucket >= rank) {
      const upper = buckets[i]!;
      const lower = i === 0 ? Math.min(0, upper) : buckets[i - 1]!; // 第一个桶的下界按 0 算
      if (inBucket === 0 || upper <= lower) return upper;
      return lower + ((upper - lower) * (rank - before)) / inBucket;
    }
    before += inBucket;
  }
  // 落进了 +Inf 桶：只知道它比最大的上界还大，返回最大的上界
  return buckets.at(-1) ?? NaN;
}
// endregion quantile

// region histogram-render
function renderSeries(name: string, buckets: readonly number[], series: Series): string[] {
  const { labels, counts, sum, count } = series;
  const lines: string[] = [];
  let cumulative = 0; // 输出的桶是累计的：le="0.5" 表示小于等于 0.5 的一共有几个
  buckets.forEach((bound, i) => {
    cumulative += counts[i]!;
    lines.push(`${name}_bucket${labelText(labels, ['le', formatNumber(bound)])} ${cumulative}`);
  });
  lines.push(`${name}_bucket${labelText(labels, ['le', '+Inf'])} ${count}`);
  lines.push(`${name}_sum${labelText(labels)} ${formatNumber(sum)}`);
  lines.push(`${name}_count${labelText(labels)} ${count}`);
  return lines;
}
// endregion histogram-render

// region histogram
function createHistogram(
  name: string,
  help: string,
  buckets: readonly number[],
): Family & { metric: Histogram } {
  if (buckets.some((bound, i) => !Number.isFinite(bound) || (i > 0 && bound <= buckets[i - 1]!))) {
    throw new RangeError(`直方图 ${name} 的桶上界要从小到大排列，收到 ${buckets.join(', ')}`);
  }
  const all = new Map<string, Series>(); // 标签文本 → 这条序列
  const seriesOf = (labels: Labels): Series => {
    const key = labelText(labels);
    let found = all.get(key);
    if (found === undefined) {
      found = { labels, counts: new Array<number>(buckets.length + 1).fill(0), sum: 0, count: 0 };
      all.set(key, found);
    }
    return found;
  };
  return {
    type: 'histogram',
    metric: {
      observe: (value, labels = {}) => observeInto(seriesOf(labels), buckets, value),
      quantile: (q, labels = {}) => {
        const series = all.get(labelText(labels));
        return series === undefined ? NaN : estimateQuantile(series, buckets, q);
      },
    },
    render: () => [
      ...header(name, help, 'histogram'),
      ...[...all.values()].flatMap((series) => renderSeries(name, buckets, series)),
    ],
  };
}
// endregion histogram

// region registry
export function createRegistry(): Registry {
  const families = new Map<string, Family>();

  /** 同一个名字再注册一次，拿到的是同一个指标；类型不同时报错 */
  function register<F extends Family>(name: string, type: Family['type'], make: () => F): F {
    const existing = families.get(name);
    if (existing !== undefined) {
      if (existing.type !== type) throw new Error(`指标 ${name} 已经注册成了 ${existing.type}`);
      return existing as F;
    }
    const family = make();
    families.set(name, family);
    return family;
  }

  return {
    counter: (name, help) => register(name, 'counter', () => createCounter(name, help)).metric,
    gauge: (name, help) => register(name, 'gauge', () => createGauge(name, help)).metric,
    histogram: (name, help, buckets) =>
      register(name, 'histogram', () => createHistogram(name, help, buckets)).metric,
    render: () => [...families.values()].flatMap((family) => family.render()).join('\n') + '\n',
  };
}
// endregion registry
