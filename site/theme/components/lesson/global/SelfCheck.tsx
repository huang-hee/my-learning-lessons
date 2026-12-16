import { Link } from '@rspress/core/theme';
import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Icon } from '../../../icons/Icon.tsx';
import { curriculum, lessonHref } from '../../../lib/data.ts';
import { Button } from '../../ui/Button.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { SelfCheckContext, SelfCheckIndexContext } from '../self-check-context.ts';
import {
  assertRemedialExists,
  normalizeRemedial,
  questionNumbersText,
  recordFirstAnswer,
  resultAnnouncement,
  selfCheckResult,
  type FirstAnswers,
  type SelfCheckQuestion,
} from '../self-check-logic.ts';
import '../authoring.css';

export interface SelfCheckProps {
  children?: ReactNode;
}

interface QuizLikeProps {
  question: string;
  options: unknown;
  number?: unknown;
  remedial?: unknown;
}

/** 组内的题目：按属性识别 Quiz，课文里 Quiz 是全局组件，元素类型不一定是同一个引用 */
function isQuizElement(node: ReactNode): node is ReactElement<QuizLikeProps> {
  if (!isValidElement<Partial<QuizLikeProps>>(node)) return false;
  return typeof node.props.question === 'string' && Array.isArray(node.props.options);
}

/** 从子元素里取出题目和补课编号；编号写错直接报错，构建时渲染失败 */
function collectQuestions(children: ReactNode): SelfCheckQuestion[] {
  const quizzes = Children.toArray(children).filter(isQuizElement);
  if (quizzes.length === 0) throw new Error('SelfCheck：里面至少要放一道 Quiz');
  return quizzes.map((quiz, index) => {
    const { question, number, remedial } = quiz.props;
    const where = `自测题「${question.slice(0, 20)}」`;
    const ids = normalizeRemedial(remedial, where);
    assertRemedialExists(ids, curriculum, where);
    return { index, number: typeof number === 'number' ? number : index + 1, remedial: ids };
  });
}

/**
 * 自测组：把一组自测题包起来，题目后面给出补课清单。
 * 每道题以第一次作答为准，重做不改变清单；结果只在当前页面，刷新后重来。
 * 课文里直接写：
 * <SelfCheck>
 *   <Quiz question="…" options={['…', '…']} answer={1} remedial="R.1" />
 *   <Quiz question="…" options={['…', '…']} answer={2} remedial={['R.1', 'R.2']} />
 * </SelfCheck>
 */
export default function SelfCheck({ children }: SelfCheckProps) {
  const questions = useMemo(() => collectQuestions(children), [children]);
  const [answers, setAnswers] = useState<FirstAnswers>({});
  // 重新自测时换掉 key，让组内题目全部回到未作答
  const [round, setRound] = useState(0);
  const [cleared, setCleared] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  const titleId = `${useId()}-title`;
  const result = selfCheckResult(questions, answers, curriculum);
  const reporter = useMemo(
    () => ({
      report: (index: number, correct: boolean) => {
        setCleared(false);
        setAnswers((current) => recordFirstAnswer(current, index, correct));
      },
    }),
    [],
  );

  // 清空后焦点回到第一题，键盘用户可以直接重新作答
  useEffect(() => {
    if (!focusFirst.current) return;
    focusFirst.current = false;
    // 单选的选项是 button，多选的是 label 里的 input；与 Quiz 重做后的取法一致
    rootRef.current
      ?.querySelector<HTMLElement>('.mll-quiz__options button, .mll-quiz__options input')
      ?.focus();
  }, [round]);

  const restart = () => {
    setAnswers({});
    setCleared(true);
    focusFirst.current = true;
    setRound((value) => value + 1);
  };

  // 组内题目按出现顺序编号，序号经上下文交给题目
  const items: ReactNode[] = [];
  let quizIndex = 0;
  for (const child of Children.toArray(children)) {
    if (!isQuizElement(child)) {
      items.push(child);
      continue;
    }
    items.push(
      <SelfCheckIndexContext.Provider key={`quiz-${quizIndex}`} value={quizIndex}>
        {child}
      </SelfCheckIndexContext.Provider>,
    );
    quizIndex += 1;
  }

  // 只在做完和清空时播报一次，逐题的对错由题目自己播报
  const announcement = result.done ? resultAnnouncement(result) : cleared ? '已清空全部作答' : '';

  return (
    <div className="mll-self-check" ref={rootRef}>
      <SelfCheckContext.Provider value={reporter}>
        {/* 题号计数器只在这一层重置：组内从 1 编号，组后的题接着组前的题号 */}
        <div className="mll-self-check__quizzes">
          <Fragment key={round}>{items}</Fragment>
        </div>
      </SelfCheckContext.Provider>

      <section className="mll-self-check__result" aria-labelledby={titleId}>
        <div className="mll-self-check__head">
          <p className="mll-self-check__title" id={titleId}>
            自测结果
          </p>
          <p className="mll-self-check__progress">
            {result.done
              ? `答对 ${result.correct} / ${result.total} 题`
              : `已完成 ${result.answered} / ${result.total} 题`}
          </p>
        </div>

        {result.done &&
          (result.remedial.length === 0 ? (
            <p className="mll-self-check__summary mll-self-check__summary--pass">
              <Icon name="circle-check" className="mll-self-check__summary-icon" />
              全部答对，可以直接跳过 R 组（按需补课），回到主线继续。
            </p>
          ) : (
            <div className="mll-self-check__plan">
              <p className="mll-self-check__summary">
                按答错的题，建议先补下面 {result.remedial.length} 节课，补完回到主线：
              </p>
              <ul className="mll-self-check__list">
                {result.remedial.map(({ lesson, questions: numbers }) => (
                  <li key={lesson.id} className="mll-self-check__item">
                    <Link className="mll-self-check__link" href={lessonHref(lesson)}>
                      <span className="mll-self-check__number">{lesson.id}</span>
                      <span className="mll-self-check__lesson">{lesson.title}</span>
                    </Link>
                    {lesson.status !== 'published' && <Tag>编写中</Tag>}
                    <span className="mll-self-check__questions">
                      对应{questionNumbersText(numbers)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}

        <p className="mll-self-check__note">
          每题以第一次作答为准，重做不会改变补课清单。结果只保存在当前页面，刷新后需要重新作答。
        </p>
        <div className="mll-self-check__actions">
          <Button
            variant="secondary"
            size="sm"
            icon="rotate-ccw"
            onClick={restart}
            disabled={result.answered === 0}
          >
            重新自测
          </Button>
        </div>
        <p className="mll-visually-hidden" aria-live="polite">
          {announcement}
        </p>
      </section>
    </div>
  );
}
