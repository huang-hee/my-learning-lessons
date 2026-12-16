// 自测组（SelfCheck）的纯逻辑：补课编号校验、首次作答记录、补课清单归并
import type { Curriculum, Lesson } from '@mll/curriculum';

/** 一道题在自测组里的信息：题号与对应的补课编号 */
export interface SelfCheckQuestion {
  /** 在自测组里的序号，从 0 开始 */
  index: number;
  /** 显示的题号 */
  number: number;
  remedial: string[];
}

/** 每道题第一次作答是否答对，键是题目在自测组里的序号 */
export type FirstAnswers = Readonly<Record<number, boolean>>;

export interface RemedialItem {
  lesson: Lesson;
  /** 这节课对应的、第一次答错的题号，从小到大 */
  questions: number[];
}

export interface SelfCheckResult {
  total: number;
  answered: number;
  correct: number;
  /** 每道题都作答过 */
  done: boolean;
  /** 要补的课，按总表顺序；没做完时也按已作答的题归并 */
  remedial: RemedialItem[];
}

/** remedial 可以写一个编号或编号数组；统一成去重后的数组，写法不对时报错 */
export function normalizeRemedial(value: unknown, where = '自测题'): string[] {
  if (value === undefined) return [];
  const list = Array.isArray(value) ? (value as unknown[]) : [value];
  if (!list.every((item) => typeof item === 'string' && item.trim() !== '')) {
    throw new Error(`${where}：remedial 写补课编号，如 "R.1"，多个写数组，如 {['R.1', 'R.3']}`);
  }
  return [...new Set((list as string[]).map((item) => item.trim()))];
}

/** 编号必须是总表里的课程；返回找不到的编号 */
export function unknownRemedial(ids: readonly string[], curriculum: Curriculum): string[] {
  const known = new Set(curriculum.lessons.map((lesson) => lesson.id));
  return ids.filter((id) => !known.has(id));
}

/** 编号写错时报错：构建时渲染失败，不会带着错编号上线 */
export function assertRemedialExists(
  ids: readonly string[],
  curriculum: Curriculum,
  where = '自测题',
): void {
  const missing = unknownRemedial(ids, curriculum);
  if (missing.length > 0) {
    throw new Error(`${where}：补课编号 ${missing.join('、')} 不在课程总表里`);
  }
}

/** 只记第一次作答：已经记过的题不再改，重做后点对也不会把这道题从补课清单里拿掉 */
export function recordFirstAnswer(
  answers: FirstAnswers,
  index: number,
  correct: boolean,
): FirstAnswers {
  if (Object.hasOwn(answers, index)) return answers;
  return { ...answers, [index]: correct };
}

/** 按第一次作答归并补课清单：同一节课对应的多道错题合成一条 */
export function selfCheckResult(
  questions: readonly SelfCheckQuestion[],
  answers: FirstAnswers,
  curriculum: Curriculum,
): SelfCheckResult {
  const order = new Map(curriculum.lessons.map((lesson, index) => [lesson.id, index]));
  const byLesson = new Map<string, number[]>();
  let answered = 0;
  let correct = 0;
  for (const question of questions) {
    if (!Object.hasOwn(answers, question.index)) continue;
    answered += 1;
    if (answers[question.index]) {
      correct += 1;
      continue;
    }
    for (const id of question.remedial) {
      byLesson.set(id, [...(byLesson.get(id) ?? []), question.number]);
    }
  }
  const remedial = [...byLesson.entries()]
    .flatMap(([id, numbers]) => {
      const lesson = curriculum.lessons.find((item) => item.id === id);
      return lesson ? [{ lesson, questions: [...new Set(numbers)].sort((a, b) => a - b) }] : [];
    })
    .sort((a, b) => (order.get(a.lesson.id) ?? 0) - (order.get(b.lesson.id) ?? 0));
  return {
    total: questions.length,
    answered,
    correct,
    done: questions.length > 0 && answered === questions.length,
    remedial,
  };
}

/** 题号列表的读法：「第 2、5 题」 */
export function questionNumbersText(numbers: readonly number[]): string {
  return `第 ${numbers.join('、')} 题`;
}

/** 做完后读屏播报一次的结论 */
export function resultAnnouncement(result: SelfCheckResult): string {
  if (!result.done) return '';
  const head = `自测完成，答对 ${result.correct} / ${result.total} 题`;
  return result.remedial.length === 0
    ? `${head}，可以跳过按需补课`
    : `${head}，需要补 ${result.remedial.length} 节课`;
}
