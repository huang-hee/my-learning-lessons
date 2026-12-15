import { readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { XMLParser } from 'fast-xml-parser';
import type { CaseResult, ReporterAdapter } from './types.ts';

/**
 * JUnit XML 适配器：Vitest、pytest、Maven Surefire 都能产出这种格式。
 *
 * 用例名优先取 `<property name="requirement">`：pytest 的用例名必须是合法标识符，
 * 写不下带标点的中文要求，所以判题测试把要求写在 docstring 里，由 conftest 记成这个属性。
 */
export const REQUIREMENT_PROPERTY = 'requirement';

const ARRAY_TAGS = new Set(['testsuite', 'testcase', 'failure', 'error', 'property', 'skipped']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  // 实体由 decodeEntities 一次性解码：解析器默认不解码 &#10; 这类数字引用，
  // 而 pytest 会把失败说明里的换行写成 &#10;；分两次解码又会把 &amp;#10; 错解成换行
  processEntities: false,
  cdataPropName: '#cdata',
  isArray: (tagName) => ARRAY_TAGS.has(tagName),
});

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity.startsWith('#')) {
      const code =
        entity[1] === 'x' || entity[1] === 'X'
          ? parseInt(entity.slice(2), 16)
          : Number(entity.slice(1));
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[entity] ?? whole;
  });
}

type XmlNode = Record<string, unknown>;

function isNode(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function children(node: XmlNode, tag: string): XmlNode[] {
  const value = node[tag];
  if (!Array.isArray(value)) return [];
  // 空元素（如 <skipped/>）解析出来是空字符串，统一成空对象
  return value.map((item) => (isNode(item) ? item : {}));
}

function attribute(node: XmlNode, name: string): string | undefined {
  const value = node[`@_${name}`];
  return typeof value === 'string' ? decodeEntities(value) : undefined;
}

function textOf(node: XmlNode): string {
  const value = node['#text'];
  const text = typeof value === 'string' ? decodeEntities(value) : '';
  // CDATA 里的内容是原文，不能再解码实体
  const cdata = node['#cdata'];
  const raw = Array.isArray(cdata) ? cdata.join('') : typeof cdata === 'string' ? cdata : '';
  return text + raw;
}

function collectTestcases(node: XmlNode, result: XmlNode[]): void {
  result.push(...children(node, 'testcase'));
  for (const suite of children(node, 'testsuite')) collectTestcases(suite, result);
  const nested = node['testsuites'];
  if (isNode(nested)) collectTestcases(nested, result);
}

export function parseJUnitXml(xml: string): CaseResult[] {
  const root: unknown = parser.parse(xml);
  if (!isNode(root)) throw new Error('报告不是合法的 XML');
  const testcases: XmlNode[] = [];
  collectTestcases(root, testcases);

  return testcases.map((testcase) => {
    const requirement = children(
      isNode(testcase['properties']) ? testcase['properties'] : {},
      'property',
    ).find((property) => attribute(property, 'name') === REQUIREMENT_PROPERTY);
    const rawName = attribute(testcase, 'name');
    // 测试文件整个没能加载（语法错误、导入失败）时，Vitest 用文件路径同时作为类名和用例名
    const fileFailed = rawName !== undefined && rawName === attribute(testcase, 'classname');
    const name =
      (requirement && attribute(requirement, 'value')) ??
      (fileFailed ? `判题测试没能运行（${rawName}）` : rawName) ??
      '(没有名字的用例)';

    const problem = [...children(testcase, 'failure'), ...children(testcase, 'error')][0];
    if (problem !== undefined) {
      return {
        name,
        passed: false,
        ...(fileFailed && requirement === undefined ? { loadFailed: true } : {}),
        ...describeFailure(attribute(problem, 'message') ?? '', textOf(problem)),
      };
    }
    if (children(testcase, 'skipped').length > 0) return { name, passed: false, skipped: true };
    return { name, passed: true };
  });
}

export const junitAdapter: ReporterAdapter = {
  read(reportPath) {
    return parseJUnitXml(readFileSync(reportPath, 'utf8'));
  },
};

/**
 * 从失败信息里拆出「说明、期望值、实际值、堆栈」。识别的写法依次是：
 * 1. 判题测试自己写的「期望：…」「实际：…」行（两门语言的判题测试都用这种写法）；
 * 2. Vitest 的差异块（- Expected / + Received）或 Expected: / Received: 行；
 * 3. pytest 断言改写出的 `assert 实际 == 期望`。
 * 都识别不出来时，只给说明，原始输出放进堆栈。
 */
export function describeFailure(
  rawMessage: string,
  rawBody: string,
): Pick<CaseResult, 'message' | 'expected' | 'actual' | 'stack'> {
  const message = stripVTControlCharacters(rawMessage).replace(/\r\n/g, '\n');
  const body = stripVTControlCharacters(rawBody).replace(/\r\n/g, '\n').trim();
  const source = message.trim() !== '' ? message : (body.split('\n')[0] ?? '');

  const labelled = extractLabelled(source) ?? extractLabelled(body);
  const diff = labelled === undefined ? extractVitestDiff(body) : undefined;
  const pytest =
    labelled === undefined && diff === undefined ? extractPytestCompare(source) : undefined;
  const values = labelled ?? diff ?? pytest;

  return {
    message: translateKnown(source) ?? cleanMessage(source, values !== undefined),
    ...(values ?? {}),
    ...(body === '' ? {} : { stack: body }),
  };
}

interface Values {
  expected: string;
  actual: string;
}

function extractLabelled(text: string): Values | undefined {
  const expected = /^\s*期望[：:]\s?(.*)$/m.exec(text)?.[1];
  const actual = /^\s*实际[：:]\s?(.*)$/m.exec(text)?.[1];
  if (expected === undefined || actual === undefined) return undefined;
  return { expected: expected.trim(), actual: actual.trim() };
}

function extractVitestDiff(body: string): Values | undefined {
  const lines = body.split('\n');
  const header = lines.findIndex((line) => /^\s*- Expected\b/.test(line));
  if (header !== -1 && /^\s*\+ Received\b/.test(lines[header + 1] ?? '')) {
    const expected: string[] = [];
    const actual: string[] = [];
    // 整个差异块可能统一缩进了若干格（以表头为准），去掉它之后，每行前两格是标记（「- 」「+ 」或两个空格），
    // 后面才是内容。内容自己的缩进要原样保留，否则多行 JSON 的层级就看不出来了
    const base = /^\s*/.exec(lines[header]!)?.[0].length ?? 0;
    for (const line of lines.slice(header + 3)) {
      if (line.trim() === '' || /^\s*(❯|at )/.test(line)) break;
      const marked = line.slice(base);
      const content = marked.slice(2);
      if (marked.startsWith('- ')) expected.push(content);
      else if (marked.startsWith('+ ')) actual.push(content);
      else {
        expected.push(content);
        actual.push(content);
      }
    }
    if (expected.length > 0 || actual.length > 0) {
      return { expected: expected.join('\n'), actual: actual.join('\n') };
    }
  }
  const expected = /^\s*Expected:\s?(.*)$/m.exec(body)?.[1];
  const actual = /^\s*Received:\s?(.*)$/m.exec(body)?.[1];
  if (expected !== undefined && actual !== undefined) {
    return { expected: expected.trim(), actual: actual.trim() };
  }
  return undefined;
}

function extractPytestCompare(text: string): Values | undefined {
  const match = /^(?:E\s+)?(?:AssertionError:\s*)?assert (.+?) == (.+)$/m.exec(text);
  if (match === null) return undefined;
  return { actual: match[1]!.trim(), expected: match[2]!.trim() };
}

/** 测试工具自带的英文提示，换成学习者看得懂的说法。 */
const KNOWN_MESSAGES: readonly [RegExp, (match: RegExpExecArray) => string][] = [
  [
    /Timeout \(>([\d.]+)s\) from pytest-timeout/,
    (match) =>
      `这条用例运行超过 ${Number(match[1])} 秒还没结束，被强制停止：代码可能在等一个不会来的结果，或者卡住了事件循环`,
  ],
  [
    /Test timed out in (\d+)ms/,
    (match) =>
      `这条用例运行超过 ${Number(match[1]) / 1000} 秒还没结束，被强制停止：代码可能在等一个不会来的结果`,
  ],
];

function translateKnown(text: string): string | undefined {
  for (const [pattern, describe] of KNOWN_MESSAGES) {
    const match = pattern.exec(text);
    if (match !== null) return describe(match);
  }
  return undefined;
}

/**
 * 说明只留给人看的部分：去掉断言类名前缀、期望/实际行和 pytest 的断言改写行。
 * 已经拆出期望值和实际值时，Vitest 附在说明后面的「: expected … to be …」也去掉，避免说两遍。
 */
function cleanMessage(text: string, hasValues: boolean): string {
  // pytest 在准备阶段出错时，把错误包成 failed on setup with "…"，只留里面的内容
  const wrapped = /^failed on (?:setup|teardown) with "([\s\S]*)"$/.exec(text.trim());
  if (wrapped !== null) text = wrapped[1]!;
  let lines = text.replace(/^AssertionError(?: \[ERR_ASSERTION\])?:\s*/, '').split('\n');
  // 判题测试的约定是「说明在前，期望、实际在后」，期望行之后都是测试工具附加的断言细节
  const labelled = lines.findIndex((line) => /^\s*期望[：:]/.test(line));
  if (labelled !== -1) lines = lines.slice(0, labelled);
  const [first = '', ...rest] = lines.filter(
    (line) =>
      !/^\s*(实际[：:]|assert |\+\s+where |E\s)/.test(line) &&
      // Vitest 比较对象时附加的英文说明，期望值和实际值已经单独列出，不再重复
      !/^\s*\(\d+ matching propert(?:y|ies) omitted from actual\)\s*$/.test(line),
  );
  const head = hasValues ? first.replace(/(?:^|: )expected .*$/, '') : first;
  return [head, ...rest].join('\n').trim();
}
