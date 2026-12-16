import { useContext, useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../../../icons/Icon.tsx';
import { Button } from '../../ui/Button.tsx';
import { InlineText } from '../InlineText.tsx';
import {
  isQuizCorrect,
  normalizeQuiz,
  quizOptionState,
  type QuizOptionState,
} from '../lesson-utils.ts';
import { SelfCheckContext, SelfCheckIndexContext } from '../self-check-context.ts';
import '../authoring.css';

export interface QuizProps {
  /** single 单选（点选即判定）；multi 多选（选好后提交）。默认 single */
  type?: 'single' | 'multi';
  /** 题目；反引号包住的部分显示为行内代码 */
  question: string;
  /** 选项，至少两个；反引号同上 */
  options: string[];
  /** 正确选项的序号，从 1 开始；多选题写数组，如 [1, 3] */
  answer: number | number[];
  /** 判定后显示的解释 */
  explanation?: string;
  /** 题号；不写时按出现顺序自动编号（自测组内从 1 开始） */
  number?: number;
  /** 答错时要补的课，写课程编号，如 "R.1"，多个写数组；只在 SelfCheck 里生效 */
  remedial?: string | string[];
}

const RESULT_TEXT: Partial<Record<QuizOptionState, string>> = {
  correct: '你的选择',
  wrong: '你的选择',
  answer: '正确答案',
};

function OptionMarker({ multi, state }: { multi: boolean; state: QuizOptionState }) {
  const checked = state === 'selected' || state === 'correct' || state === 'wrong';
  return (
    <span className={`mll-quiz-option__marker${multi ? ' mll-quiz-option__marker--multi' : ''}`}>
      {multi && checked && <Icon name={state === 'wrong' ? 'x' : 'check'} size={12} />}
    </span>
  );
}

function OptionResult({ state }: { state: QuizOptionState }) {
  const text = RESULT_TEXT[state];
  if (!text) return null;
  return (
    <span className="mll-quiz-option__result">
      <Icon name={state === 'wrong' ? 'circle-x' : 'circle-check'} size={14} />
      {/* 读屏念到这里时补上对错 */}
      {state === 'correct' && <span className="mll-visually-hidden">，正确，</span>}
      {state === 'wrong' && <span className="mll-visually-hidden">，错误，</span>}
      {text}
    </span>
  );
}

/**
 * 自测题。单选点选后立即显示对错和解释；多选选好后点「提交答案」；判定后可重做。
 * 课文里直接写：
 * <Quiz type="single" question="…" options={['…', '…']} answer={2} explanation="…" />
 */
export default function Quiz(props: QuizProps) {
  const { question, explanation, number } = props;
  const spec = normalizeQuiz(props, question);
  const multi = spec.type === 'multi';
  const [selected, setSelected] = useState<number[]>([]);
  const [judged, setJudged] = useState(false);
  const pendingFocus = useRef<'first' | 'redo' | undefined>(undefined);
  const optionsRef = useRef<HTMLDivElement>(null);
  const redoRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const questionId = `${id}-question`;
  const correct = judged && isQuizCorrect(spec.correct, selected);
  const selfCheck = useContext(SelfCheckContext);
  const selfCheckIndex = useContext(SelfCheckIndexContext);

  // 在自测组里时把判定结果报上去，自测组只记第一次
  const judge = (picked: number[]) => {
    setJudged(true);
    if (selfCheck && selfCheckIndex !== null) {
      selfCheck.report(selfCheckIndex, isQuizCorrect(spec.correct, picked));
    }
  };

  // 判定或重做后选项会锁定 / 解锁、按钮会换掉，把焦点放到下一步要操作的地方
  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = undefined;
    if (target === 'redo') redoRef.current?.focus();
    if (target === 'first')
      optionsRef.current?.querySelector<HTMLElement>('button, input')?.focus();
  }, [judged]);

  const chooseSingle = (index: number) => {
    if (judged) return;
    setSelected([index]);
    judge([index]);
  };

  const toggleMulti = (index: number) => {
    setSelected((current) =>
      current.includes(index) ? current.filter((item) => item !== index) : [...current, index],
    );
  };

  const submit = () => {
    if (selected.length === 0) return;
    pendingFocus.current = 'redo';
    judge(selected);
  };

  const redo = () => {
    setSelected([]);
    pendingFocus.current = 'first';
    setJudged(false);
  };

  return (
    <div
      className={`mll-quiz${multi ? ' mll-quiz--multi' : ''}`}
      role="group"
      aria-labelledby={questionId}
    >
      <p className="mll-quiz__meta">
        {number === undefined ? <span className="mll-quiz__number" /> : `第 ${number} 题`}
        {' · '}
        {multi ? '多选' : '单选'}
      </p>
      <p className="mll-quiz__question" id={questionId}>
        <InlineText text={question} />
      </p>

      <div className="mll-quiz__options" ref={optionsRef}>
        {spec.options.map((option, index) => {
          const state = quizOptionState(index, spec.correct, selected, judged);
          const className = `mll-quiz-option mll-quiz-option--${state}`;
          const content = (
            <>
              <OptionMarker multi={multi} state={state} />
              <span className="mll-quiz-option__text">
                <InlineText text={option} />
              </span>
              <OptionResult state={state} />
            </>
          );
          if (multi) {
            return (
              <label key={index} className={className}>
                <input
                  type="checkbox"
                  className="mll-quiz-option__input"
                  checked={selected.includes(index)}
                  disabled={judged}
                  onChange={() => toggleMulti(index)}
                />
                {content}
              </label>
            );
          }
          return (
            // 单选用按钮而不是单选框：单选框的方向键会直接改选，在「点选即判定」下容易误答
            <button
              key={index}
              type="button"
              className={className}
              aria-pressed={selected.includes(index)}
              aria-disabled={judged || undefined}
              onClick={() => chooseSingle(index)}
            >
              {content}
            </button>
          );
        })}
      </div>

      <div className="mll-quiz__live" aria-live="polite">
        {judged && (
          <div
            className={`mll-quiz__feedback mll-quiz__feedback--${correct ? 'correct' : 'wrong'}`}
          >
            <Icon
              name={correct ? 'circle-check' : 'circle-x'}
              className="mll-quiz__feedback-icon"
            />
            <div className="mll-quiz__feedback-body">
              <p className="mll-quiz__feedback-title">{correct ? '回答正确' : '回答错误'}</p>
              {explanation && (
                <p className="mll-quiz__feedback-text">
                  <InlineText text={explanation} />
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="mll-quiz__footer">
        {judged ? (
          <Button variant="ghost" size="sm" icon="rotate-ccw" onClick={redo} ref={redoRef}>
            重做这道题
          </Button>
        ) : multi ? (
          <>
            <Button size="sm" onClick={submit} disabled={selected.length === 0}>
              提交答案
            </Button>
            <span className="mll-quiz__hint">可多选，选好后提交</span>
          </>
        ) : (
          <span className="mll-quiz__hint">选择一项后立即显示对错和解释</span>
        )}
      </div>
    </div>
  );
}
