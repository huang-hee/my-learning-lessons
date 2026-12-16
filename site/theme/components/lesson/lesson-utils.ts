// 课文组件用到的纯逻辑：与 React、DOM 无关，便于单测

/** 一段文字里被反引号包住的部分按行内代码显示 */
export interface TextSegment {
  text: string;
  code: boolean;
}

/**
 * 按反引号切分文字：frontmatter、组件 props 里的字符串不经过 Markdown 解析，
 * 作者仍习惯用反引号标代码。规则与 Markdown 的行内代码一致：
 * - 连续 n 个反引号开头，遇到同样恰好 n 个反引号才结束，所以含反引号的代码用双反引号包住，如 `` `a${string}` ``；
 * - 代码两端各有一个空格且不全是空格时，去掉这两个空格（便于代码以反引号开头或结尾）；
 * - 找不到配对的反引号按普通文字保留。
 */
export function splitInlineCode(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let plain = '';
  let index = 0;
  const runLength = (at: number) => {
    let end = at;
    while (text[end] === '`') end += 1;
    return end - at;
  };
  while (index < text.length) {
    if (text[index] !== '`') {
      plain += text[index];
      index += 1;
      continue;
    }
    const open = runLength(index);
    let close = -1;
    for (let cursor = index + open; cursor < text.length;) {
      if (text[cursor] !== '`') {
        cursor += 1;
        continue;
      }
      const length = runLength(cursor);
      if (length === open) {
        close = cursor;
        break;
      }
      cursor += length;
    }
    if (close < 0) {
      plain += text.slice(index, index + open);
      index += open;
      continue;
    }
    let code = text.slice(index + open, close);
    if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') {
      code = code.slice(1, -1);
    }
    if (plain) segments.push({ text: plain, code: false });
    plain = '';
    segments.push({ text: code, code: true });
    index = close + open;
  }
  if (plain) segments.push({ text: plain, code: false });
  return segments;
}

/**
 * 代码块标题是不是文件路径：只由路径字符组成（字母数字、点、斜杠、连字符等，没有空格和中文），
 * 且带目录或扩展名。路径放不下时逐段省略；其余说明性标题（如「参考答案，第三幕」）换行显示全文。
 */
export function isPathTitle(title: string): boolean {
  return /^[\w@~.+\-/<>]+$/.test(title) && /[/.]/.test(title);
}

/**
 * 文件路径放不下时的候选显示，从长到短：完整路径、逐段省略开头、最后只剩「…/文件名」。
 * 文件名永远保留，界面依次尝试直到放得下。
 */
export function pathCandidates(path: string): string[] {
  const parts = path.split('/').filter((part) => part !== '');
  const candidates = [path];
  for (let start = 1; start < parts.length; start += 1) {
    candidates.push(`…/${parts.slice(start).join('/')}`);
  }
  return candidates;
}

const LANGUAGE_LABELS: Record<string, string> = {
  ts: 'TS',
  typescript: 'TS',
  tsx: 'TSX',
  js: 'JS',
  javascript: 'JS',
  jsx: 'JSX',
  mjs: 'JS',
  cjs: 'JS',
  py: 'Python',
  python: 'Python',
  rs: 'Rust',
  rust: 'Rust',
  java: 'Java',
  go: 'Go',
  sh: 'Shell',
  bash: 'Shell',
  zsh: 'Shell',
  shell: 'Shell',
  console: 'Shell',
  json: 'JSON',
  jsonc: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  html: 'HTML',
  css: 'CSS',
  sql: 'SQL',
  md: 'Markdown',
  mdx: 'MDX',
  diff: 'Diff',
};

/** 代码块头部的语言标识；纯文本不显示 */
const OUTPUT_LANGS = new Set(['text', 'txt', 'plaintext', 'output']);
const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'console', 'powershell', 'ps1']);

/** 代码块类别：源码（带文件路径和行号）、命令、输出（后两者不显示行号） */
export function codeBlockKind(lang: string | undefined): 'source' | 'shell' | 'output' {
  const key = lang?.trim().toLowerCase() ?? '';
  if (!key || OUTPUT_LANGS.has(key)) return 'output';
  if (SHELL_LANGS.has(key)) return 'shell';
  return 'source';
}

export function codeLanguageLabel(lang: string | undefined): string | undefined {
  const key = lang?.trim().toLowerCase();
  if (!key || key === 'txt' || key === 'text' || key === 'plaintext') return undefined;
  return LANGUAGE_LABELS[key] ?? key.toUpperCase();
}

const LESSON_LANGUAGES: Record<string, string> = {
  react: 'React',
  node: 'Node.js',
  nodejs: 'Node.js',
  typescript: 'TypeScript',
  ts: 'TypeScript',
  javascript: 'JavaScript',
  js: 'JavaScript',
  python: 'Python',
  py: 'Python',
  java: 'Java',
  rust: 'Rust',
  go: 'Go',
};

/** 课文 frontmatter 的语言标识 → 显示名 */
export function lessonLanguageName(language: string): string {
  const key = language.trim().toLowerCase();
  return LESSON_LANGUAGES[key] ?? language.trim();
}

/** 外链显示的域名：去掉 www.；站内相对地址或解析不了时返回 undefined */
export function linkDomain(href: string): string | undefined {
  if (!/^https?:\/\//i.test(href)) return undefined;
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
}

export function isExternalHref(href: string | undefined): boolean {
  return href !== undefined && /^(?:[a-z][a-z\d+.-]*:)?\/\//i.test(href);
}

// ---------- 自测题 ----------

export type QuizType = 'single' | 'multi';

export interface QuizInput {
  type?: string;
  options?: unknown;
  /** 正确选项的序号，从 1 开始；多选传数组 */
  answer?: unknown;
}

export interface QuizSpec {
  type: QuizType;
  options: string[];
  /** 正确选项的下标，从 0 开始，已排序去重 */
  correct: number[];
}

/** 作者写错时让构建失败并指出错在哪，比静默显示一道判不对的题好 */
export function normalizeQuiz(input: QuizInput, question = ''): QuizSpec {
  const where = question ? `自测题「${question.slice(0, 20)}」` : '自测题';
  const type = input.type ?? 'single';
  if (type !== 'single' && type !== 'multi') {
    throw new Error(`${where}：type 只能是 "single" 或 "multi"，收到 ${JSON.stringify(type)}`);
  }
  const { options } = input;
  if (
    !Array.isArray(options) ||
    options.length < 2 ||
    !options.every((o) => typeof o === 'string')
  ) {
    throw new Error(`${where}：options 需要至少两个字符串选项`);
  }
  const raw = Array.isArray(input.answer) ? (input.answer as unknown[]) : [input.answer];
  if (raw.length === 0 || !raw.every((n) => Number.isInteger(n))) {
    throw new Error(`${where}：answer 写正确选项的序号（从 1 开始），多选题写数组，如 [1, 3]`);
  }
  const correct = [...new Set((raw as number[]).map((n) => n - 1))].sort((a, b) => a - b);
  const outOfRange = correct.find((index) => index < 0 || index >= options.length);
  if (outOfRange !== undefined) {
    throw new Error(`${where}：answer 里的序号 ${outOfRange + 1} 超出了选项数 ${options.length}`);
  }
  if (type === 'single' && correct.length !== 1) {
    throw new Error(`${where}：单选题只能有一个正确答案，多个正确答案请用 type="multi"`);
  }
  return { type, options, correct };
}

export function isQuizCorrect(correct: readonly number[], selected: readonly number[]): boolean {
  const picked = new Set(selected);
  return picked.size === correct.length && correct.every((index) => picked.has(index));
}

/**
 * 选项状态：判定前只有「未选 / 已选」；判定后选中且对、选中且错、未选但正确（漏选或单选选错时标出正确答案）。
 */
export type QuizOptionState = 'default' | 'selected' | 'correct' | 'wrong' | 'answer';

export function quizOptionState(
  index: number,
  correct: readonly number[],
  selected: readonly number[],
  judged: boolean,
): QuizOptionState {
  const isSelected = selected.includes(index);
  const isCorrect = correct.includes(index);
  if (!judged) return isSelected ? 'selected' : 'default';
  if (isSelected) return isCorrect ? 'correct' : 'wrong';
  return isCorrect ? 'answer' : 'default';
}

// ---------- 配图 ----------

export interface FigureEntry {
  width: number;
  height: number;
  widths: number[];
  /** 源图内容哈希，拼进地址让重新出图后缓存失效；旧清单没有时不拼 */
  hash?: string;
}

export interface FigureSources {
  src: string;
  srcSet: string;
  zoomSrc: string;
  width: number;
  height: number;
}

/** 正文显示两档，与 scripts/build-images.ts 的 DISPLAY_WIDTHS 对应 */
const DISPLAY_WIDTHS = [800, 1600] as const;

/**
 * 按清单拼出正文 srcset 与放大用的原尺寸地址。原图比某档窄时该档按原宽输出，
 * 所以 srcset 的宽度描述要用实际宽度，相同宽度只留一档。
 */
export function figureSources(
  name: string,
  entry: FigureEntry,
  withBase: (path: string) => string,
): FigureSources {
  const version = entry.hash ? `?v=${entry.hash}` : '';
  const url = (file: string) => `${withBase(`/images/${file}`)}${version}`;
  const seen = new Set<number>();
  const candidates: string[] = [];
  for (const width of DISPLAY_WIDTHS) {
    const actual = Math.min(width, entry.width);
    if (seen.has(actual)) continue;
    seen.add(actual);
    candidates.push(`${url(`${name}.${width}.webp`)} ${actual}w`);
  }
  return {
    src: url(`${name}.800.webp`),
    srcSet: candidates.join(', '),
    zoomSrc: url(`${name}.webp`),
    width: entry.width,
    height: entry.height,
  };
}

/** 课文在本阶段的位置：第 N 节，共 M 节 */
export function lessonPosition(
  lessons: readonly { id: string }[],
  lessonId: string,
): { index: number; total: number } {
  return { index: lessons.findIndex((item) => item.id === lessonId) + 1, total: lessons.length };
}
