// 指标：按 Prometheus 文本格式输出，名字见规格第 9 节。写法同 2.15 的 metrics.ts，这里只用到计数器和仪表，
// 仪表的值在输出时现取（连接数、订阅数这类随时可以数出来的量，不用另外维护一份计数）。

export interface Metrics {
  counter(name: string, help: string): { inc(): void };
  gauge(name: string, help: string, read: () => number): void;
  render(): string;
}

export function createMetrics(): Metrics {
  const lines: (() => string[])[] = [];
  return {
    counter(name, help) {
      let value = 0;
      lines.push(() => [`# HELP ${name} ${help}`, `# TYPE ${name} counter`, `${name} ${value}`]);
      return {
        inc() {
          value += 1;
        },
      };
    },
    gauge(name, help, read) {
      lines.push(() => [`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, `${name} ${read()}`]);
    },
    render: () => `${lines.flatMap((line) => line()).join('\n')}\n`,
  };
}
