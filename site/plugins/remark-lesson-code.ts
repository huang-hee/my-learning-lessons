import path from 'node:path';
import type { Code, Root } from 'mdast';
import { visit } from 'unist-util-visit';

export interface SliceOptions {
  /** 区域名，对应源文件里的 `region 名字` 标记 */
  region?: string | undefined;
  /** 行号范围：`3-8`、`3`、`3-`，从 1 开始，含两端 */
  lines?: string | undefined;
  /** 只用于报错信息，取代码块 file 属性的原值 */
  file?: string | undefined;
}

export interface RemarkLessonCodeOptions {
  /** 仓库根的绝对路径，自动标题按它算相对路径 */
  repoRoot: string;
  /** 文档根目录，解析 `file="/…"` 时使用，与 Rspress 内置读取规则一致 */
  docDirectory?: string | undefined;
  /** 解析 `file="<root>/…"` 时的根目录；Rspress 用的是进程工作目录，默认同样取它 */
  root?: string | undefined;
}

/** 只用到 vfile 的路径，不依赖 vfile 包本身 */
interface FileLike {
  path?: string | undefined;
}

const ERROR_PREFIX = '[remark-lesson-code]';

// 与 Rspress 内置的代码块属性解析保持同一套规则，避免同一个 meta 两边读出不同的值
const META_ATTRIBUTE = /(?:^|\s)([\w-]+)=(?:"([^"]*)"|'([^']*)'|`([^`]*)`|([^\s]+))(?=\s|$)/g;

/**
 * 区域标记的候选行：`// region 名字`、`# region 名字`、`-- region 名字`（SQL）、`<!-- region 名字 -->`（XML、HTML）
 * 及对应的 endregion，`region` 前可带 `#`。
 * 名字取到行尾（去掉首尾空白），可以是中文、可以含空格，如「SSE 格式」。
 * 候选行只有成对出现（同名的 region 与 endregion，嵌套正确）才算标记，
 * 落单的行按普通注释处理，所以「# region 选择要看部署文档」这类注释不会被误删。
 */
const MARKER_CANDIDATE = /^\s*(?:\/\/|#|--)\s*#?\s*(end)?region\s+(\S(?:.*\S)?)\s*$/;
const XML_MARKER_CANDIDATE = /^\s*<!--\s*#?\s*(end)?region\s+(\S(?:.*\S)?)\s*-->\s*$/;

const LINES_PATTERN = /^(\d+)(?:-(\d*))?$/;

interface Marker {
  kind: 'start' | 'end';
  name: string;
}

interface RegionPair {
  name: string;
  /** region 行的下标（从 0 开始） */
  start: number;
  /** endregion 行的下标 */
  end: number;
}

interface MarkerScan {
  pairs: RegionPair[];
  /** 成对标记所在的行下标，截取结果里要去掉 */
  markerLines: Set<number>;
  /** 有 region 行、但没能和同名 endregion 正确配对的名字：用来给出准确的报错 */
  unpairedStarts: Map<string, number>;
}

export function getMetaValue(meta: string | null | undefined, name: string): string | undefined {
  if (!meta?.includes(`${name}=`)) return undefined;
  for (const match of meta.matchAll(META_ATTRIBUTE)) {
    if (match[1] === name) return match[2] ?? match[3] ?? match[4] ?? match[5];
  }
  return undefined;
}

function parseCandidate(line: string): Marker | undefined {
  const match = XML_MARKER_CANDIDATE.exec(line) ?? MARKER_CANDIDATE.exec(line);
  if (!match?.[2]) return undefined;
  return { kind: match[1] ? 'end' : 'start', name: match[2] };
}

/**
 * 用栈给候选行配对：endregion 关闭栈里最近的同名 region，二者之间还开着的区域视为交叉、不算配对。
 * 没有同名 region 可关的 endregion 是普通注释。
 */
function scanMarkers(lines: readonly string[]): MarkerScan {
  const open: { name: string; index: number }[] = [];
  const pairs: RegionPair[] = [];
  const unpairedStarts = new Map<string, number>();
  lines.forEach((line, index) => {
    const marker = parseCandidate(line);
    if (!marker) return;
    if (marker.kind === 'start') {
      open.push({ name: marker.name, index });
      return;
    }
    const at = open.findLastIndex((item) => item.name === marker.name);
    if (at < 0) return;
    for (const crossed of open.slice(at + 1)) unpairedStarts.set(crossed.name, crossed.index);
    const opened = open[at];
    open.length = at;
    if (opened) pairs.push({ name: marker.name, start: opened.index, end: index });
  });
  for (const left of open) unpairedStarts.set(left.name, left.index);
  const markerLines = new Set(pairs.flatMap((pair) => [pair.start, pair.end]));
  return { pairs, markerLines, unpairedStarts };
}

/** 文件末尾的换行不算一行，否则「文件共 N 行」会比编辑器里看到的多一行 */
function splitLines(source: string): string[] {
  const lines = source.split(/\r?\n/);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}

function fail(file: string | undefined, detail: string, total: number): never {
  const where = file ? `${file}：` : '';
  throw new Error(`${ERROR_PREFIX} ${where}${detail}（文件共 ${total} 行）`);
}

function findRegion(
  lines: readonly string[],
  scan: MarkerScan,
  region: string,
  file: string | undefined,
) {
  const name = region.trim();
  const matched = scan.pairs.filter((pair) => pair.name === name);
  if (matched.length > 1) {
    fail(file, `区域「${name}」出现了 ${matched.length} 次，无法确定引用哪一段`, lines.length);
  }
  const pair = matched[0];
  if (!pair) {
    const start = scan.unpairedStarts.get(name);
    if (start !== undefined) {
      fail(
        file,
        `区域「${name}」从第 ${start + 1} 行开始，但没有对应的「endregion ${name}」，或与其他区域交叉`,
        lines.length,
      );
    }
    fail(file, `区域「${name}」不存在`, lines.length);
  }
  return { from: pair.start + 1, to: pair.end };
}

function findLines(lines: readonly string[], range: string, file: string | undefined) {
  const total = lines.length;
  const match = LINES_PATTERN.exec(range.trim());
  if (!match) fail(file, `行号范围「${range}」格式不对，应为 3、3-8 或 3-`, total);
  const first = Number(match[1]);
  const last = match[2] === undefined ? first : match[2] === '' ? total : Number(match[2]);
  if (first < 1 || last < first) fail(file, `行号范围「${range}」不合法`, total);
  if (first > total || last > total) fail(file, `行号范围「${range}」超出文件行数`, total);
  return { from: first - 1, to: last };
}

interface NumberedLine {
  text: string;
  /** 在源文件里的行号，从 1 开始 */
  number: number;
}

function dedent(lines: readonly NumberedLine[]): NumberedLine[] {
  const indents = lines
    .filter((line) => line.text.trim() !== '')
    .map((line) => line.text.length - line.text.trimStart().length);
  const common = indents.length === 0 ? 0 : Math.min(...indents);
  return lines.map((line) => ({
    ...line,
    text: line.text.trim() === '' ? '' : line.text.slice(common),
  }));
}

/** 去掉首尾空行：区域标记旁常留空行，代码块里不需要 */
function trimBlank(lines: readonly NumberedLine[]): NumberedLine[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]?.text.trim() === '') start += 1;
  while (end > start && lines[end - 1]?.text.trim() === '') end -= 1;
  return lines.slice(start, end);
}

export interface SliceResult {
  code: string;
  /** 每一行在源文件里的行号（从 1 开始），与 code 的行一一对应 */
  lineNumbers: number[];
  /** 第一行的源文件行号，等于 lineNumbers[0] */
  startLine: number;
}

/**
 * 按区域名或行号截取源码：去掉成对的区域标记行、公共缩进和首尾空行。
 * 两者都不传时返回整个文件（同样去掉标记行）。出错时抛 Error，信息带文件、区域或行号、总行数。
 */
export function sliceSource(source: string, options: SliceOptions = {}): string {
  return sliceSourceWithLines(source, options).code;
}

/** 同 sliceSource，另外返回每一行在源文件里的真实行号，代码块据此逐行显示行号 */
export function sliceSourceWithLines(source: string, options: SliceOptions = {}): SliceResult {
  const { region, lines: range, file } = options;
  const lines = splitLines(source);
  if (region !== undefined && range !== undefined) {
    fail(file, `region="${region}" 与 lines="${range}" 不能同时使用`, lines.length);
  }
  const scan = scanMarkers(lines);
  const { from, to } =
    region !== undefined
      ? findRegion(lines, scan, region, file)
      : range !== undefined
        ? findLines(lines, range, file)
        : { from: 0, to: lines.length };

  const kept: NumberedLine[] = [];
  for (let index = from; index < to; index += 1) {
    if (!scan.markerLines.has(index)) kept.push({ text: lines[index] ?? '', number: index + 1 });
  }
  const body = trimBlank(dedent(kept));
  if (body.length === 0) {
    const what = region !== undefined ? `区域「${region}」` : `行号范围「${range ?? ''}」`;
    fail(file, `${what}里没有代码（只有空行或区域标记）`, lines.length);
  }
  return {
    code: body.map((line) => line.text).join('\n'),
    lineNumbers: body.map((line) => line.number),
    startLine: body[0]?.number ?? 1,
  };
}

/** 兼容旧调用：只要第一行行号时用它 */
export function sliceSourceWithStart(
  source: string,
  options: SliceOptions = {},
): { code: string; startLine: number } {
  const { code, startLine } = sliceSourceWithLines(source, options);
  return { code, startLine };
}

/** 行号压缩成区间写进代码块 meta：18,19,20,22 → "18-20,22" */
export function encodeLineNumbers(numbers: readonly number[]): string {
  const parts: string[] = [];
  let index = 0;
  while (index < numbers.length) {
    const first = numbers[index] ?? 0;
    let last = first;
    while (numbers[index + 1] === last + 1) {
      index += 1;
      last += 1;
    }
    parts.push(first === last ? `${first}` : `${first}-${last}`);
    index += 1;
  }
  return parts.join(',');
}

export function decodeLineNumbers(encoded: string): number[] {
  return encoded.split(',').flatMap((part) => {
    const [a, b] = part.split('-').map(Number);
    if (a === undefined || !Number.isInteger(a)) return [];
    const last = b === undefined ? a : b;
    return Array.from({ length: Math.max(0, last - a + 1) }, (_, offset) => a + offset);
  });
}

function resolveFilePath(
  file: string,
  markdownPath: string,
  options: RemarkLessonCodeOptions,
): string {
  if (file.startsWith('<root>/')) {
    return path.join(options.root ?? process.cwd(), file.slice('<root>/'.length));
  }
  if (file.startsWith('/')) {
    if (!options.docDirectory) {
      throw new Error(`${ERROR_PREFIX} ${file}：以 / 开头的路径需要在插件选项里提供 docDirectory`);
    }
    return path.join(options.docDirectory, file.slice(1));
  }
  return path.resolve(path.dirname(markdownPath), file);
}

function assertInsideRepo(file: string, vfile: FileLike, options: RemarkLessonCodeOptions): string {
  if (!vfile.path) {
    throw new Error(`${ERROR_PREFIX} ${file}：拿不到课文文件路径，无法解析引用路径`);
  }
  const absolute = resolveFilePath(file, vfile.path, options);
  const relative = path.relative(options.repoRoot, absolute);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(
      `${ERROR_PREFIX} ${file}：引用的文件在仓库之外（${absolute}），只能引用仓库内的源文件`,
    );
  }
  return relative.split(path.sep).join('/');
}

function transformCode(node: Code, vfile: FileLike, options: RemarkLessonCodeOptions): void {
  const file = getMetaValue(node.meta, 'file');
  if (file === undefined) return;
  // 不论是否写了 title，都先确认引用在仓库内
  const repoPath = assertInsideRepo(file, vfile, options);

  const { code, lineNumbers } = sliceSourceWithLines(node.value, {
    file,
    region: getMetaValue(node.meta, 'region'),
    lines: getMetaValue(node.meta, 'lines'),
  });
  node.value = code;
  // 交给 shiki 转换器逐行挂上源文件的真实行号（中间去掉的标记行不会让后面的行号错位）
  if (getMetaValue(node.meta, 'sourceLines') === undefined) {
    node.meta = `${node.meta ?? ''} sourceLines="${encodeLineNumbers(lineNumbers)}"`.trim();
  }
  if (getMetaValue(node.meta, 'title') === undefined) {
    node.meta = `${node.meta ?? ''} title="${repoPath}"`.trim();
  }
}

/**
 * 截取课文代码块引用的源码。需排在 Rspress 内置的 `file=` 读取之后运行，
 * 此时代码块的 value 已是整个文件内容；放在 markdown.remarkPlugins 里即满足。
 */
export default function remarkLessonCode(options: RemarkLessonCodeOptions) {
  if (!options?.repoRoot) {
    throw new Error(`${ERROR_PREFIX} 缺少插件选项 repoRoot`);
  }
  return (tree: Root, vfile: FileLike): void => {
    visit(tree, 'code', (node) => {
      transformCode(node, vfile, options);
    });
  };
}
