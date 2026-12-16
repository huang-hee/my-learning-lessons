import { readFileSync } from 'node:fs';
import { DOCS_DIR, listTexts } from '../lesson-files.ts';
import { attributeValue, childrenOf, componentsInScript, isJsx, parseMdx } from '../mdx.ts';
import type { CheckIssue, CheckOutcome, ContentCheck } from '../types.ts';

/** 单选题少于这个数时不判「正确项最长」 */
export const LONGEST_MIN_QUESTIONS = 4;
/** 单选题少于这个数时不判「答案位置集中」 */
export const POSITION_MIN_QUESTIONS = 5;
/** 同一位置的正确答案占比超过它判失败 */
export const POSITION_MAX_SHARE = 0.6;

/** 从课文里读出的一道自测题；读不出的字段为 undefined，由检查报出 */
export interface ParsedQuiz {
  line: number;
  /** 页面上显示的题号：自测组内从 1 编号，组外的题接着组外编号 */
  number: number;
  inSelfCheck: boolean;
  type: string;
  options: string[] | undefined;
  /** 正确选项的序号，从 1 开始 */
  answer: number[] | undefined;
  explanation: string | undefined;
  /** 属性写成了算不出来的表达式 */
  unreadable: string[];
}

export function parseQuizzes(source: string): ParsedQuiz[] {
  const tree = parseMdx(source);
  const quizzes: ParsedQuiz[] = [];
  let outerNumber = 0;
  const visit = (node: unknown, group: { count: number } | undefined) => {
    if (isJsx(node) && node.name === 'SelfCheck') {
      const inner = { count: 0 };
      for (const child of childrenOf(node)) visit(child, inner);
      return;
    }
    if (isJsx(node) && node.name === 'Quiz') {
      let number: number;
      if (group) number = ++group.count;
      else number = ++outerNumber;
      const unreadable: string[] = [];
      const read = (name: string) => {
        const value = attributeValue(node, name);
        if (value === undefined) unreadable.push(name);
        return value ?? undefined;
      };
      const type = read('type');
      const options = read('options');
      const answer = read('answer');
      const explanation = read('explanation');
      const explicitNumber = read('number');
      quizzes.push({
        line: node.position?.start?.line ?? 0,
        number: typeof explicitNumber === 'number' ? explicitNumber : number,
        inSelfCheck: group !== undefined,
        type: typeof type === 'string' ? type : 'single',
        options:
          Array.isArray(options) && options.every((item) => typeof item === 'string')
            ? options
            : undefined,
        answer:
          typeof answer === 'number'
            ? [answer]
            : Array.isArray(answer) && answer.every((item) => typeof item === 'number')
              ? answer
              : undefined,
        explanation: typeof explanation === 'string' ? explanation : undefined,
        unreadable,
      });
      return;
    }
    for (const child of childrenOf(node)) visit(child, group);
  };
  visit(tree, undefined);
  return quizzes;
}

// ---------- 显示文字：与站点 InlineText 一样处理反引号 ----------

/** 去掉行内代码的反引号（规则同 Markdown：n 个反引号开头、恰好 n 个结束，两端空格各去一个） */
export function displayText(text: string): string {
  let out = '';
  let index = 0;
  const runLength = (at: number) => {
    let end = at;
    while (text[end] === '`') end += 1;
    return end - at;
  };
  while (index < text.length) {
    if (text[index] !== '`') {
      out += text[index];
      index += 1;
      continue;
    }
    const open = runLength(index);
    let close = -1;
    for (let cursor = index + open; cursor < text.length;) {
      const length = text[cursor] === '`' ? runLength(cursor) : 0;
      if (length === open) {
        close = cursor;
        break;
      }
      cursor += Math.max(length, 1);
    }
    if (close < 0) {
      out += text.slice(index, index + open);
      index += open;
      continue;
    }
    let code = text.slice(index + open, close);
    if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') {
      code = code.slice(1, -1);
    }
    out += code;
    index = close + open;
  }
  return out;
}

/** 显示的字符数：按字符而不是 UTF-16 码元计 */
export function displayLength(text: string): number {
  return Array.from(displayText(text)).length;
}

// ---------- 检查 ----------

function label(quiz: ParsedQuiz): string {
  return `${quiz.inSelfCheck ? '自测组' : ''}第 ${quiz.number} 题（第 ${quiz.line} 行）`;
}

/** 单选题里正确项是唯一最长一项 */
export function correctIsUniqueLongest(quiz: ParsedQuiz): boolean {
  const { options, answer } = quiz;
  if (!options || answer?.length !== 1) return false;
  const lengths = options.map(displayLength);
  const correct = lengths[answer[0]! - 1];
  if (correct === undefined) return false;
  return lengths.every((length, index) => index === answer[0]! - 1 || length < correct);
}

export function findQuizProblems(file: string, source: string): CheckIssue[] {
  let quizzes: ParsedQuiz[];
  let scripted: number[];
  try {
    quizzes = parseQuizzes(source);
    scripted = componentsInScript(parseMdx(source), 'Quiz');
  } catch (error) {
    return [
      { location: file, message: `课文解析失败，无法检查自测题：${(error as Error).message}` },
    ];
  }
  const issues: CheckIssue[] = scripted.map((line) => ({
    location: `${file}:${line}`,
    message: 'Quiz 要直接写成标签，不能写在 {…} 表达式或 export 里：检查读不出它的选项和答案',
  }));

  for (const quiz of quizzes) {
    const location = `${file}:${quiz.line}`;
    if (quiz.unreadable.length > 0) {
      issues.push({
        location,
        message: `${label(quiz)}的 ${quiz.unreadable.join('、')} 要写成字面量（字符串、数字或它们的数组），检查读不出来`,
      });
    }
    const { options, answer } = quiz;
    if (!options) {
      if (!quiz.unreadable.includes('options')) {
        issues.push({ location, message: `${label(quiz)}缺少 options 或写法不对` });
      }
    } else {
      const seen = new Map<string, number>();
      options.forEach((option, index) => {
        const key = displayText(option).trim();
        const first = seen.get(key);
        if (first === undefined) seen.set(key, index + 1);
        else
          issues.push({
            location,
            message: `${label(quiz)}的第 ${first} 项和第 ${index + 1} 项重复`,
          });
      });
    }
    if (!answer) {
      if (!quiz.unreadable.includes('answer')) {
        issues.push({ location, message: `${label(quiz)}缺少 answer 或写法不对` });
      }
    } else if (options) {
      const outOfRange = answer.filter(
        (value) => !Number.isInteger(value) || value < 1 || value > options.length,
      );
      if (outOfRange.length > 0) {
        issues.push({
          location,
          message: `${label(quiz)}的 answer ${outOfRange.join('、')} 超出选项范围（1～${options.length}）`,
        });
      }
    }
    if (quiz.explanation === undefined || quiz.explanation.trim() === '') {
      if (!quiz.unreadable.includes('explanation')) {
        issues.push({ location, message: `${label(quiz)}缺少 explanation（判定后显示的解释）` });
      }
    }
  }

  const singles = quizzes.filter(
    (quiz) =>
      quiz.type === 'single' &&
      quiz.options !== undefined &&
      quiz.answer?.length === 1 &&
      quiz.answer[0]! >= 1 &&
      quiz.answer[0]! <= quiz.options.length,
  );

  if (singles.length >= LONGEST_MIN_QUESTIONS) {
    const longest = singles.filter(correctIsUniqueLongest);
    if (longest.length > singles.length / 2) {
      issues.push({
        location: file,
        message: `${singles.length} 道单选题里有 ${longest.length} 道的正确项是唯一最长的一项，超过一半，靠长度就能猜：${longest.map(label).join('、')}`,
      });
    }
  }

  if (singles.length >= POSITION_MIN_QUESTIONS) {
    const counts = new Map<number, number>();
    for (const quiz of singles)
      counts.set(quiz.answer![0]!, (counts.get(quiz.answer![0]!) ?? 0) + 1);
    const [position, count] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]!;
    if (count / singles.length > POSITION_MAX_SHARE) {
      const distribution = [...counts.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([at, n]) => `第 ${at} 项 ${n} 道`)
        .join('、');
      issues.push({
        location: file,
        message: `${singles.length} 道单选题里有 ${count} 道的正确答案在第 ${position} 项，超过六成。分布：${distribution}`,
      });
    }
  }
  return issues;
}

/** 自测题选项：全部课文里的 Quiz（含 SelfCheck 里的） */
export const quizOptionsCheck: ContentCheck = {
  name: '自测题选项',
  run({ repoRoot }): CheckOutcome {
    const texts = listTexts(repoRoot) ?? [];
    if (texts.length === 0) return { nothingToCheck: `${DOCS_DIR} 下还没有课文` };
    return texts.flatMap((text) =>
      findQuizProblems(text.file, readFileSync(text.fileAbsolute, 'utf8')),
    );
  },
};
