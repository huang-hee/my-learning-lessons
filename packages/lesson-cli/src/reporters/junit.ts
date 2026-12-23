import { readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { XMLParser } from 'fast-xml-parser';
import { parseJudgeReport, type JudgeReport } from './report.ts';
import type { CaseResult, ReporterAdapter } from './types.ts';
import { splitUnsupported, UNSUPPORTED } from './unsupported.ts';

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

/** Python 判题插件写在没跑到的用例上，见 packages/lesson-kit-py/src/lesson_kit/pytest_plugin.py */
const NOT_RUN = '没有跑到：';

/** 测试进程在一条用例跑到一半时中断：pytest 只写了耗时，连名字都还没写 */
const INTERRUPTED: CaseResult = {
  name: '正在判的这一条，以及排在它后面的要求',
  passed: false,
  skipped: true,
  message: '判题跑到一半被中断了，后面的要求都没有结论',
};

/** Vitest 把用例之外的错误（未捕获的异常、测试进程突然退出）放在这个名字下面 */
const UNHANDLED = 'vitest unhandled errors';
const WORKER_EXITED =
  /Worker exited unexpectedly(?: with (?:exit )?(?:code|signal) (\S+))?.*? while running test file (.+)$/m;

const isSameFile = (path: string, classname: string): boolean =>
  classname !== '' && (path === classname || path.replaceAll('\\', '/').endsWith(`/${classname}`));

/** 跑到一半测试进程就退出了的文件 → 退出码或信号 */
function findLostFiles(testcases: readonly XmlNode[]): Map<string, string | undefined> {
  const lost = new Map<string, string | undefined>();
  for (const testcase of testcases) {
    if (attribute(testcase, 'classname') !== UNHANDLED) continue;
    const text = children(testcase, 'error').map(textOf).join('\n');
    const [, how, file] = WORKER_EXITED.exec(text) ?? [];
    if (file !== undefined) lost.set(file.trim(), how);
  }
  return lost;
}

function lostFile(files: readonly (readonly [string, string | undefined])[]): CaseResult {
  return {
    name: '判题测试没能运行（测试进程突然退出）',
    passed: false,
    loadFailed: true,
    message: '测试进程跑到一半突然退出了，这个文件里的要求都没有结论',
    expected: '测试进程跑完全部要求',
    actual: files
      .map(([file, how]) => `${file}${how === undefined ? '' : `：退出码或信号是 ${how}`}`)
      .concat('多半是内存用完了：检查有没有停不下来的循环一直往数组或字符串里追加')
      .join('\n'),
  };
}

/** describe 里的 beforeAll 失败时，里面的用例都被跳过，原因记在用 describe 的名字命名的用例上 */
function findBrokenSuites(testcases: readonly XmlNode[]): Set<string> {
  const nameOf = (testcase: XmlNode): string => attribute(testcase, 'name') ?? '';
  const skipped = testcases.filter((item) => children(item, 'skipped').length > 0).map(nameOf);
  return new Set(
    testcases
      .filter((item) => children(item, 'failure').length + children(item, 'error').length > 0)
      .map(nameOf)
      .filter((name) => skipped.some((other) => other.startsWith(`${name} > `))),
  );
}

export function parseJUnitXml(xml: string): CaseResult[] {
  const root: unknown = parser.parse(xml);
  if (!isNode(root)) throw new Error('报告不是合法的 XML');
  const testcases: XmlNode[] = [];
  collectTestcases(root, testcases);

  const lost = findLostFiles(testcases);
  const brokenSuites = findBrokenSuites(testcases);
  return testcases.map((testcase) => {
    const properties = children(
      isNode(testcase['properties']) ? testcase['properties'] : {},
      'property',
    );
    const property = (wanted: string): string | undefined => {
      const found = properties.find((item) => attribute(item, 'name') === wanted);
      return found && attribute(found, 'value');
    };
    const requirement = property(REQUIREMENT_PROPERTY);
    const rawName = attribute(testcase, 'name');
    // 测试文件整个没能加载（语法错误、导入失败）时，Vitest 用文件路径同时作为类名和用例名
    const fileFailed = rawName !== undefined && rawName === attribute(testcase, 'classname');
    const name = requirement ?? (fileFailed ? `判题测试没能运行（${rawName}）` : rawName);
    if (name === undefined) return INTERRUPTED;

    const classname = attribute(testcase, 'classname') ?? '';
    if (classname === UNHANDLED && lost.size > 0) return lostFile([...lost]);
    if (brokenSuites.has(rawName ?? '')) {
      const [failure] = [...children(testcase, 'failure'), ...children(testcase, 'error')];
      return {
        name: `判题测试没能运行（${rawName}）`,
        passed: false,
        loadFailed: true,
        ...describeFailure(attribute(failure!, 'message') ?? '', textOf(failure!)),
      };
    }

    const problem = [...children(testcase, 'failure'), ...children(testcase, 'error')][0];
    if (problem !== undefined) {
      return {
        name,
        passed: false,
        ...(fileFailed && requirement === undefined ? { loadFailed: true } : {}),
        ...describeFailure(attribute(problem, 'message') ?? '', textOf(problem)),
      };
    }
    const reason = children(testcase, 'skipped').map((item) => attribute(item, 'message') ?? '')[0];
    if (reason?.startsWith(NOT_RUN) === true) {
      return { name, passed: false, skipped: true, message: reason.slice(NOT_RUN.length) };
    }
    // Vitest 的报告里没有跳过的原因，写在用例的标注里；pytest 直接写在跳过的原因里
    const unsupported =
      reason === undefined ? undefined : (property(UNSUPPORTED) ?? splitUnsupported(reason));
    if (unsupported !== undefined) return { name, passed: true, unsupported };
    // 进程中途退出时，Vitest 把这个文件里还没跑的用例也写成通过
    if (
      children(testcase, 'skipped').length > 0 ||
      [...lost.keys()].some((file) => isSameFile(file, classname))
    ) {
      return { name, passed: false, skipped: true };
    }
    return { name, passed: true };
  });
}

export const junitAdapter: ReporterAdapter = {
  read(reportPath) {
    const text = readFileSync(reportPath, 'utf8');
    return text.startsWith('{') ? parseJudgeReport(text).results : parseJUnitXml(text);
  },
  unchecked: (reportPath) => jsonReport(reportPath)?.unchecked,
  notes: (reportPath) => jsonReport(reportPath)?.notes ?? [],
};

/** java.ts 和课程自己的运行脚本写的是 JSON 报告，lesson.json 里 reporter 仍可能是 junit */
function jsonReport(reportPath: string): JudgeReport | undefined {
  const text = readFileSync(reportPath, 'utf8');
  return text.startsWith('{') ? parseJudgeReport(text) : undefined;
}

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
  const plain = stripVTControlCharacters(rawMessage).replace(/\r\n/g, '\n');
  // pytest 在准备阶段出错时，把错误包成 failed on setup with "…"，只留里面的内容
  const message =
    /^failed on (?:setup|teardown) with "([\s\S]*)"$/.exec(plain.trim())?.[1] ?? plain;
  const body = stripVTControlCharacters(rawBody).replace(/\r\n/g, '\n').trim();
  const source = message.trim() !== '' ? message : (body.split('\n')[0] ?? '');

  const labelled = extractLabelled(source) ?? extractLabelled(body, true);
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

/** 测试工具接在说明后面的内容：pytest 的断言改写行、Vitest 的英文比较、调用栈 */
const APPENDED = /^\s*(?:assert |\+\s+where |E\s|❯ |at \S)/;
const VITEST_COMPARE = /: expected .* to /;
const MAX_VALUE_LINES = 40;
const MAX_VALUE_CHARS = 4000;

/** 期望、实际都可以有好几行（如格式化的 JSON、程序的输出） */
function extractLabelled(text: string, inBody = false): Values | undefined {
  const lines = text.split('\n');
  const expectedAt = lines.findIndex((line) => /^\s*期望[：:]/.test(line));
  const actualAt = lines.findIndex((line, at) => at > expectedAt && /^\s*实际[：:]/.test(line));
  if (expectedAt === -1 || actualAt === -1) return undefined;
  let end = actualAt + 1;
  while (
    end < lines.length &&
    !APPENDED.test(lines[end]!) &&
    !VITEST_COMPARE.test(lines[end - 1]!) &&
    // 正文里说明后面隔一个空行就是测试工具自己的输出
    !(inBody && lines[end]!.trim() === '')
  ) {
    end += 1;
  }
  const value = (from: number, to: number): string => {
    const [first = '', ...rest] = lines.slice(from, to);
    const head = first.replace(/^\s*(?:期望|实际)[：:]\s?/, '').trim();
    return clip([...(head === '' ? [] : [head]), ...rest].join('\n').trimEnd());
  };
  return { expected: value(expectedAt, actualAt), actual: value(actualAt, end) };
}

/** 差异前面保留几行相同的内容，看得出改的是哪一处 */
const DIFF_CONTEXT_LINES = 5;

/** 对象的差异只看第一处不同附近的内容：前面相同的几千行说明不了什么 */
function clipDiff(lines: readonly string[], firstChange: number): string {
  const from = Math.max(0, firstChange - DIFF_CONTEXT_LINES);
  // 省掉的不多时不如都留着
  if (from <= DIFF_CONTEXT_LINES) return clip(lines.join('\n'));
  return `……（前面 ${from} 行两边相同，全文共 ${lines.length} 行）\n${clip(lines.slice(from).join('\n'))}`;
}

/** 太长的值只留开头，写明省略了多少；完整内容在 --verbose 的堆栈里 */
function clip(value: string): string {
  const kept = value.split('\n').slice(0, MAX_VALUE_LINES).join('\n').slice(0, MAX_VALUE_CHARS);
  if (kept.length === value.length) return value;
  const rest = value.slice(kept.length);
  const lines = rest.split('\n').length - 1;
  const omitted = `${lines === 0 ? '' : `${lines} 行、`}${rest.trim().length} 个字符`;
  return `${kept}\n……（后面还有 ${omitted}，加 --verbose 看完整内容）`;
}

function extractVitestDiff(body: string): Values | undefined {
  const lines = body.split('\n');
  const header = lines.findIndex((line) => /^\s*- Expected\b/.test(line));
  if (header !== -1 && /^\s*\+ Received\b/.test(lines[header + 1] ?? '')) {
    const expected: string[] = [];
    const actual: string[] = [];
    let firstChange: number | undefined;
    // 整个差异块可能统一缩进了若干格（以表头为准），去掉它之后，每行前两格是标记（「- 」「+ 」或两个空格），
    // 后面才是内容。内容自己的缩进要原样保留，否则多行 JSON 的层级就看不出来了
    const base = /^\s*/.exec(lines[header]!)?.[0].length ?? 0;
    for (const line of lines.slice(header + 3)) {
      if (line.trim() === '' || /^\s*(❯|at )/.test(line)) break;
      const marked = line.slice(base);
      if (marked.startsWith('@@ ')) continue;
      const content = marked.slice(2);
      if (/^[-+] /.test(marked)) firstChange ??= Math.min(expected.length, actual.length);
      if (marked.startsWith('- ')) expected.push(content);
      else if (marked.startsWith('+ ')) actual.push(content);
      else {
        expected.push(content);
        actual.push(content);
      }
    }
    if (expected.length > 0 || actual.length > 0) {
      return {
        expected: clipDiff(expected, firstChange ?? 0),
        actual: clipDiff(actual, firstChange ?? 0),
      };
    }
  }
  const expected = /^\s*Expected:\s?(.*)$/m.exec(body)?.[1];
  const actual = /^\s*Received:\s?(.*)$/m.exec(body)?.[1];
  if (expected !== undefined && actual !== undefined) {
    return { expected: clip(expected.trim()), actual: clip(actual.trim()) };
  }
  return undefined;
}

function extractPytestCompare(text: string): Values | undefined {
  const match = /^(?:E\s+)?(?:AssertionError:\s*)?assert (.+?) == (.+)$/m.exec(text);
  if (match === null) return undefined;
  return { actual: clip(match[1]!.trim()), expected: clip(match[2]!.trim()) };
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

/** 判题里用 AbortSignal.timeout、vi.waitFor 等学习者的代码，等到了超时 */
const WAITED =
  /The operation was aborted due to timeout|(?:Headers|Body|Connect) Timeout Error|Timed out in wait(?:For|Until)!/;

function translateKnown(text: string): string | undefined {
  for (const [pattern, describe] of KNOWN_MESSAGES) {
    const match = pattern.exec(text);
    if (match !== null) return describe(match);
  }
  return WAITED.test(text)
    ? '判题等到超时也没有等到你的代码给出结果：代码可能卡住了，或者要等全部做完才返回'
    : undefined;
}

/**
 * 说明只留给人看的部分：去掉断言类名前缀、期望/实际行和 pytest 的断言改写行。
 * 已经拆出期望值和实际值时，Vitest 附在说明后面的「: expected … to be …」也去掉，避免说两遍。
 */
function cleanMessage(text: string, hasValues: boolean): string {
  let lines = text.replace(/^(?:AssertionError(?: \[ERR_ASSERTION\])?|Failed):\s*/, '').split('\n');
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
