// 把一条 trace 的 span 画成终端里的一棵树：名字、耗时，右边是在整个请求里的时间段。示例和课文的输出都用它。
import { SpanStatusCode } from '@opentelemetry/api';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';

const ms = (time: readonly [number, number]) => time[0] * 1000 + time[1] / 1e6;

/** 字符串在终端里占几列：中文占两列 */
function widthOf(text: string): number {
  let width = 0;
  for (const char of text) width += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(char) ? 2 : 1;
  return width;
}

const padEnd = (text: string, width: number) =>
  text + ' '.repeat(Math.max(0, width - widthOf(text)));

export function renderTree(spans: readonly ReadableSpan[], barWidth = 32): string[] {
  if (spans.length === 0) return ['（没有记录到 span）'];
  const ids = new Set(spans.map((span) => span.spanContext().spanId));
  const children = new Map<string | undefined, ReadableSpan[]>();
  for (const span of spans) {
    const parent = span.parentSpanContext?.spanId;
    const key = parent !== undefined && ids.has(parent) ? parent : undefined; // 父 span 不在这里（比如在上游服务里）就当树根
    children.set(key, [...(children.get(key) ?? []), span]);
  }
  for (const list of children.values()) list.sort((a, b) => ms(a.startTime) - ms(b.startTime));
  const start = Math.min(...spans.map((span) => ms(span.startTime)));
  const end = Math.max(...spans.map((span) => ms(span.endTime)));
  const scale = barWidth / Math.max(end - start, 1);

  const rows: { label: string; duration: string; bar: string; note: string }[] = [];
  const walk = (span: ReadableSpan, prefix: string, isLast: boolean, isRoot: boolean) => {
    const from = Math.round((ms(span.startTime) - start) * scale);
    const length = Math.max(1, Math.round((ms(span.endTime) - ms(span.startTime)) * scale));
    const error = span.status.code === SpanStatusCode.ERROR;
    rows.push({
      label: isRoot ? span.name : `${prefix}${isLast ? '└─ ' : '├─ '}${span.name}`,
      duration: `${(ms(span.endTime) - ms(span.startTime)).toFixed(0)} ms`,
      bar: ' '.repeat(from) + (error ? '✗' : '█').repeat(Math.min(length, barWidth - from)),
      note: error ? `  ✗ ${span.status.message ?? '出错'}` : '',
    });
    const kids = children.get(span.spanContext().spanId) ?? [];
    const nextPrefix = isRoot ? '' : prefix + (isLast ? '   ' : '│  ');
    kids.forEach((kid, i) => walk(kid, nextPrefix, i === kids.length - 1, false));
  };
  const roots = children.get(undefined) ?? [];
  roots.forEach((root) => walk(root, '', true, true));
  const labelWidth = Math.max(...rows.map((row) => widthOf(row.label)));
  const durationWidth = Math.max(...rows.map((row) => row.duration.length));
  return rows.map((row) =>
    `${padEnd(row.label, labelWidth)}  ${row.duration.padStart(durationWidth)}  ${padEnd(row.bar, barWidth)}${row.note}`.trimEnd(),
  );
}
