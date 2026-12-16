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
// 第 3 步：按标签分开累加，render() 输出每一条序列。照着下面 createGauge 的写法来
function createCounter(name: string, help: string): Family & { metric: Counter } {
  return {
    type: 'counter',
    metric: {
      inc() {},
    },
    render: () => header(name, help, 'counter'),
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

// region histogram
// 第 3 步：observe() 按上界分桶计数，quantile() 从分桶估算分位数，render() 输出累计的桶、_sum 和 _count
function createHistogram(
  name: string,
  help: string,
  buckets: readonly number[],
): Family & { metric: Histogram } {
  void buckets;
  return {
    type: 'histogram',
    metric: {
      observe() {},
      quantile: () => NaN,
    },
    render: () => header(name, help, 'histogram'),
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
