import { useRef, useState } from 'react';
import type {
  Stage12Task,
  Stage12TaskAttempt,
  Stage12TaskEvent,
  Stage12TaskExecution,
} from '@mll/contracts';
import { formatTime } from './RunView';
import activeIcon from './assets/task-active.svg';
import successIcon from './assets/task-completed.svg';
import failedIcon from './assets/task-failed.svg';
import replayIcon from './assets/task-replay.svg';
import warningIcon from './assets/task-warning.svg';
import { taskIsActive } from './useTaskData';

const attemptLabels: Record<Stage12TaskAttempt['status'], string> = {
  running: '开始',
  succeeded: '成功',
  failed: '失败',
  timed_out: '超时',
  cancelled: '已取消',
};

function attemptTone(status: Stage12TaskAttempt['status'], deadLetter: boolean) {
  if (deadLetter) return { tone: 'danger', icon: failedIcon };
  if (status === 'succeeded') return { tone: 'success', icon: successIcon };
  if (status === 'failed' || status === 'timed_out') return { tone: 'warning', icon: warningIcon };
  return { tone: 'neutral', icon: activeIcon };
}

function TimeLabel({ value }: { value: string }) {
  return (
    <time dateTime={value} title={value}>
      {formatTime(value)}
    </time>
  );
}

function ExecutionAttempts({
  execution,
  index,
}: {
  execution: Stage12TaskExecution;
  index: number;
}) {
  return (
    <section className="task-execution">
      <h4>执行 {index + 1}</h4>
      {execution.attempts.length === 0 && <p className="task-hint">等待执行器领取任务。</p>}
      <ol className="task-timeline">
        {execution.attempts.map((attempt, attemptIndex) => {
          const last = attemptIndex === execution.attempts.length - 1;
          const { tone, icon } = attemptTone(
            attempt.status,
            last && execution.status === 'dead_letter',
          );
          const manual = index > 0 && attemptIndex === 0;
          const detail = attempt.status === 'failed' || attempt.status === 'cancelled';
          return (
            <li key={attempt.attempt} data-tone={tone}>
              <TimeLabel value={attempt.finishedAt ?? attempt.startedAt} />
              <img src={icon} width={9} height={9} alt="" />
              <div>
                <strong>
                  第 {attempt.attempt} 次尝试{attemptLabels[attempt.status]}
                </strong>
                {detail && <small className="task-attempt-mobile">{attempt.message}</small>}
              </div>
              <small className="task-attempt-meta">
                {detail && <span>{attempt.message}</span>}
                <span>{manual ? '人工' : '自动'}</span>
              </small>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function TaskAttempts({ task }: { task: Stage12Task }) {
  const latest = task.executions.at(-1);
  if (!latest) {
    const empty = task.jobId
      ? '暂无 Go 执行记录。'
      : taskIsActive(task.status)
        ? '批准后显示 Go 执行记录。'
        : '未派发，没有执行记录。';
    return <p className="task-hint">{empty}</p>;
  }

  return (
    <>
      <ExecutionAttempts execution={latest} index={task.executions.length - 1} />
      {task.executions.slice(0, -1).map((execution, index) => (
        <details className="task-original-execution" key={execution.executionId}>
          <summary>查看原执行 {index + 1}</summary>
          <ExecutionAttempts execution={execution} index={index} />
        </details>
      ))}
    </>
  );
}

function replaySource(event: Stage12TaskEvent, task: Stage12Task) {
  if (
    event.status === 'rejected' ||
    (event.status === 'planning' && event.message.includes('已批准')) ||
    event.status === 'cancelled' ||
    (event.status === 'queued' &&
      event.executionId !== null &&
      event.executionId !== task.executions[0]?.executionId)
  ) {
    return '人工';
  }
  return '自动';
}

export function TaskReplay({ task, events }: { task: Stage12Task; events: Stage12TaskEvent[] }) {
  return (
    <ol className="task-timeline task-replay">
      {events.map((event) => (
        <li key={event.seq}>
          <TimeLabel value={event.occurredAt} />
          <img src={replayIcon} width={7} height={7} alt="" />
          <p>
            {event.message}
            {event.attempt !== null && (
              <small className="task-replay-attempt">第 {event.attempt} 次尝试</small>
            )}
          </p>
          <small>{replaySource(event, task)}</small>
        </li>
      ))}
    </ol>
  );
}

export function TaskTrace({ task, back }: { task: Stage12Task; back: () => void }) {
  const [feedback, setFeedback] = useState('');
  const traceCode = useRef<HTMLElement>(null);
  const records = [
    { label: '运行 ID', value: task.runId },
    { label: '任务 ID', value: task.jobId },
    ...(task.executions.length === 0
      ? [{ label: '执行 ID', value: null }]
      : task.executions.map(({ executionId }, index) => ({
          label: task.executions.length === 1 ? '执行 ID' : `执行 ${index + 1} ID`,
          value: executionId,
        }))),
    { label: '请求 ID', value: task.requestId },
  ];

  async function copy(label: string, value: string, code: Element | null) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(`已复制${label}`);
    } catch {
      if (code) {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = document.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setFeedback(`已选中${label}，可使用系统复制命令。`);
    }
  }

  return (
    <>
      <dl className="task-trace">
        {records.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value === null ? (
                <span className="muted">尚未生成</span>
              ) : (
                <>
                  <code>{value}</code>
                  <button
                    type="button"
                    className="task-quiet"
                    onClick={(event) =>
                      void copy(label, value, event.currentTarget.previousElementSibling)
                    }
                  >
                    复制<span className="sr-only">{label}</span>
                  </button>
                </>
              )}
            </dd>
          </div>
        ))}
        <div className="task-trace-primary">
          <dt>追踪 ID</dt>
          <dd>
            <code ref={traceCode}>{task.traceId}</code>
          </dd>
        </div>
      </dl>
      <div className="actions">
        <button
          type="button"
          className="task-tinted"
          onClick={() => void copy('追踪 ID', task.traceId, traceCode.current)}
        >
          复制追踪 ID
        </button>
        <button type="button" onClick={back}>
          返回执行记录
        </button>
      </div>
      <p className="task-copy-result" role="status">
        {feedback}
      </p>
    </>
  );
}
