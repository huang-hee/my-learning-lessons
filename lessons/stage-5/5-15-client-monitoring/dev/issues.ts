// 接收端怎样存和怎样算：按编号去重、按指纹合并、按版本统计。只放在内存里，重启就清空。
import { ROUTES } from '../solution/src/app/routes.ts';
import {
  CATALOG,
  COMPONENT_NAME,
  ERROR_CODES,
  ERROR_TYPES,
  MESSAGES,
  OWN_FILE,
} from '../solution/src/diagnostics/catalog.ts';
import { pickFields } from '../solution/src/diagnostics/pick-fields.ts';
import { LIMIT, type Report } from '../solution/src/diagnostics/report.ts';

const text = (pattern: RegExp) => (value: unknown) =>
  typeof value === 'string' && pattern.test(value);
const amount = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0;
const optional = (check: (value: unknown) => boolean) => (value: unknown) =>
  value === undefined || check(value);

// region schema
const ID = text(/^[\w-]{1,64}$/);
const FIELDS: Record<string, (value: unknown) => boolean> = {
  id: ID,
  at: amount,
  kind: text(/^(error|action|metric)$/),
  name: text(/^\w{1,40}$/),
  count: amount,
  rate: (value) => amount(value) && (value as number) <= 1,
  dropped: optional(amount),
  release: text(/^[\w.-]{1,40}$/),
  route: (value) => value === 'unknown' || ROUTES.includes(value as string),
  visitId: ID,
  sessionId: optional(ID),
  runId: optional(ID),
  traceId: optional(text(/^[0-9a-f]{32}$/)),
  source: optional(text(/^(script|promise|render|resource|handled)$/)),
  error: optional((value) => typeof value === 'object' && value !== null && validError(value)),
  trail: optional(
    (value) => Array.isArray(value) && value.length <= LIMIT.trail && value.every(validCrumb),
  ),
  data: optional((value) => typeof value === 'object' && value !== null),
};

/** 客户端的代码谁都能改，接收端要自己再查一遍。多一个没见过的字段，这一条就不收 */
export function validReport(value: unknown): value is Report {
  if (typeof value !== 'object' || value === null) return false;
  const report = value as Record<string, unknown>;
  if (Object.keys(report).some((key) => !Object.hasOwn(FIELDS, key))) return false;
  if (!Object.entries(FIELDS).every(([key, check]) => check(report[key]))) return false;
  const { kind, name, data, error } = value as Report;
  if (kind === 'error') return name === error?.type && data === undefined;
  return validFields(name, data) && CATALOG[name]!.kind === kind;
}
// endregion schema

/** 登记过的事件，字段一个不多 */
function validFields(name: string, data: object = {}): boolean {
  const picked = pickFields(name, data as Record<string, unknown>);
  return picked !== undefined && Object.keys(picked).length === Object.keys(data).length;
}

function validCrumb(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const { name, ago, data, ...rest } = value as Record<string, unknown>;
  return (
    Object.keys(rest).length === 0 &&
    typeof name === 'string' &&
    Number.isInteger(ago) &&
    typeof data === 'object' &&
    data !== null &&
    validFields(name, data)
  );
}

const isUnlisted = text(/^unlisted\(\d{1,6}\)$/);
function validFrame(value: unknown): boolean {
  const path = /^(.+):\d{1,7}:\d{1,7}$/.exec(String(value))?.[1];
  return isUnlisted(value) || (path !== undefined && OWN_FILE.test(path));
}

/** 名字、位置，或者名字加位置 */
function validComponent(value: unknown): boolean {
  const [first, place, ...rest] = String(value).split(' ');
  const named = COMPONENT_NAME.test(first!) || isUnlisted(first);
  if (place === undefined) return named || validFrame(first);
  return named && validFrame(place) && rest.length === 0;
}

function validError(value: object): boolean {
  const { type, code, message, digest, frames, components, fingerprint, ...rest } = value as Record<
    string,
    unknown
  >;
  const places = (valid: (item: unknown) => boolean) => (list: unknown) =>
    Array.isArray(list) && list.length <= LIMIT.frames && list.every(valid);
  const oneOf = (list: readonly string[]) => (item: unknown) => list.includes(item as string);
  return (
    Object.keys(rest).length === 0 &&
    (oneOf(ERROR_TYPES)(type) || text(/^[a-z]{1,9}$/)(type)) &&
    optional(oneOf(ERROR_CODES))(code) &&
    (optional(oneOf(MESSAGES))(message) || text(/^\[unrecognized, \d+ chars\]$/)(message)) &&
    optional(text(/^[0-9a-f]{8}$/))(digest) &&
    text(/^[0-9a-f]{8}$/)(fingerprint) &&
    places(validFrame)(frames) &&
    optional(places(validComponent))(components)
  );
}

export type Issue = {
  fingerprint: string;
  type: string;
  place: string;
  /** 渲染错误才有：离出错处最近的组件 */
  component?: string;
  count: number;
  visits: number;
  firstRelease: string;
  lastRelease: string;
};

export function createIssueStore() {
  const seen = new Set<string>();
  const recent: Report[] = [];
  const issues = new Map<string, Issue>();
  /** 每个指纹影响了哪些访问，用来去重 */
  const visitors = new Map<string, Set<string>>();
  /** 客户端说自己丢了几条 */
  let lost = 0;

  // region group
  function group({ error, count, visitId, release }: Report) {
    if (!error) return;
    const issue = issues.get(error.fingerprint) ?? {
      fingerprint: error.fingerprint,
      type: error.type,
      place:
        error.frames.find((frame) => !isUnlisted(frame)) ??
        error.message ??
        error.code ??
        '没有位置',
      ...(error.components && { component: error.components[0] }),
      count: 0,
      visits: 0,
      firstRelease: release,
      lastRelease: release,
    };
    issue.count += count;
    const visits = visitors.get(error.fingerprint) ?? new Set();
    visitors.set(error.fingerprint, visits.add(visitId));
    issue.visits = visits.size;
    issue.lastRelease = release;
    issues.set(error.fingerprint, issue);
  }
  // endregion group

  return {
    recent,
    /** 返回真正新收下的条数 */
    add(reports: readonly Report[]): number {
      let accepted = 0;
      for (const report of reports) {
        // 上次收下了、确认却丢在路上，客户端会用同一个编号再发一次
        if (seen.has(report.id)) continue;
        seen.add(report.id);
        if (seen.size > 1000) seen.delete(seen.values().next().value!);
        recent.unshift(report);
        if (recent.length > 40) recent.pop();
        lost += report.dropped ?? 0;
        group(report);
        accepted += 1;
      }
      return accepted;
    },
    issues: () => [...issues.values()],
    lost: () => lost,
  };
}
