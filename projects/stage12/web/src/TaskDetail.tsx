import { useEffect, useState } from 'react';
import type { Stage12Task, Stage12TaskStatus } from '@mll/contracts';
import type { TaskApi } from './api';
import { TaskActionFailure, taskScenarios } from './TaskForm';
import { TaskAttempts, TaskReplay, TaskTrace } from './TaskHistory';
import type { useTaskAction, TaskCommand } from './useTaskAction';
import { taskErrorMessage, taskIsActive, useTaskDetail } from './useTaskData';

export const taskStatusLabels: Record<Stage12TaskStatus, string> = {
  planning: '计划处理中',
  waiting_approval: '待审批',
  rejected: '已拒绝',
  queued: '排队中',
  running: '执行中',
  retry_wait: '等待重试',
  succeeded: '已完成',
  cancelled: '已取消',
  dead_letter: '已进入死信',
  failed: '失败',
};

function tone(status: Stage12TaskStatus) {
  switch (status) {
    case 'succeeded':
      return 'success';
    case 'waiting_approval':
    case 'retry_wait':
      return 'warning';
    case 'failed':
    case 'dead_letter':
      return 'danger';
    case 'rejected':
    case 'cancelled':
      return 'muted';
    default:
      return 'neutral';
  }
}

export function TaskReadFailure({
  error,
  title,
  refresh,
}: {
  error: unknown;
  title: string;
  refresh: () => void;
}) {
  return (
    <section className="panel task-placeholder" role="alert">
      <h2>{title}</h2>
      <p className="muted">{taskErrorMessage(error)}</p>
      <button type="button" className="primary" onClick={refresh}>
        重新加载
      </button>
    </section>
  );
}

function TaskReceipt({ task }: { task: Stage12Task }) {
  return (
    <div className="task-receipt">
      <div>
        <strong>工单已创建</strong>
        <span>{task.ticketId}</span>
        <small>本地模拟工单</small>
      </div>
      <p>{task.description}</p>
    </div>
  );
}

function PlanContent({ task }: { task: Stage12Task }) {
  if (task.status === 'succeeded' && task.ticketId) return <TaskReceipt task={task} />;
  if (task.status === 'waiting_approval') {
    return (
      <div className="panel task-plan">
        <h3>计划内容</h3>
        <p>{task.description}</p>
        <small>批准后进入 Go 执行队列</small>
      </div>
    );
  }
  const latest = task.executions.at(-1);
  const message =
    task.status === 'dead_letter'
      ? `已尝试 ${latest?.attempts.length ?? 0} 次。可按同一计划重新执行。`
      : task.executions.length > 1 && taskIsActive(task.status)
        ? '已开启新的执行，原执行记录保留。'
        : task.message;
  return (
    <>
      <p className="task-description">{task.description}</p>
      {message && (
        <p className="task-notice" data-tone={tone(task.status)} role="status">
          {message}
        </p>
      )}
    </>
  );
}

export function TaskDetail({
  api,
  runId,
  initial,
  active,
  canWrite,
  canApprove,
  action,
  onTaskUpdate,
  back,
  changeToken,
}: {
  api: TaskApi;
  runId: string;
  initial?: Stage12Task;
  active: boolean;
  canWrite: boolean;
  canApprove: boolean;
  action: ReturnType<typeof useTaskAction>;
  onTaskUpdate: (task: Stage12Task) => void;
  back: () => void;
  changeToken: () => void;
}) {
  const [section, setSection] = useState<'detail' | 'replay' | 'trace'>('detail');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const { task, setTask, events, eventsLoaded, error, eventError, refresh } = useTaskDetail(
    api,
    runId,
    initial,
    active && !action.busy,
    onTaskUpdate,
  );

  const hasTask = Boolean(task);
  useEffect(() => {
    if (active && hasTask) document.getElementById(`task-${section}-heading`)?.focus();
  }, [active, hasTask, section]);

  function run(command: TaskCommand) {
    void action.perform(command, (updated) => {
      setTask(updated);
      onTaskUpdate(updated);
      setConfirmCancel(false);
    });
  }

  const failure = action.failures[runId];
  const canAct = !action.busy && !failure?.retryable;
  const latest = task?.executions.at(-1);
  const readOnly = !canWrite && !canApprove;
  const pending = task?.status === 'waiting_approval';
  const approved = task?.status === 'planning' && /已批准|等待派发/.test(task.message);
  const decisionSent = task?.status === 'planning' && task.message.startsWith('审批决定已提交');
  const canCancel = canWrite && !!task && taskIsActive(task.status);
  const canDecide = canApprove && pending;
  const canRetry = canWrite && task?.status === 'dead_letter';
  const cancelling = confirmCancel && canCancel;
  let status = task && taskStatusLabels[task.status];
  if (approved) status = '已批准，等待派发';
  else if (decisionSent) status = '审批处理中';
  else if (task?.status === 'planning') status = '正在生成计划';
  else if (task && task.executions.length > 1 && taskIsActive(task.status)) {
    status = '正在重新执行';
  }

  return (
    <article className="task-detail">
      <button
        type="button"
        className="mobile-only task-return"
        disabled={action.busy}
        onClick={back}
      >
        返回任务列表
      </button>
      {error !== undefined && (
        <TaskReadFailure error={error} title="任务详情暂时无法加载" refresh={refresh} />
      )}
      {!task && error === undefined && <p role="status">正在加载任务详情…</p>}
      {task && (
        <>
          <header className="task-detail-header">
            <h2 id="task-detail-heading" tabIndex={-1}>
              {task.title}
            </h2>
            <div className="task-detail-meta">
              <span className="badge task-status" data-tone={tone(task.status)} role="status">
                {status}
              </span>
              <small>演示模式&nbsp; {taskScenarios[task.scenario]}</small>
            </div>
          </header>
          {section === 'detail' && (
            <>
              {readOnly && <p className="task-hint">当前凭据为只读，可以查看任务结果与历史。</p>}
              {cancelling ? (
                <section className="panel task-plan">
                  <h3>取消此任务？</h3>
                  <p>
                    {task.jobId || approved || decisionSent
                      ? '取消后将停止后续执行，已记录的尝试会保留。'
                      : '尚未派发，取消后不会创建工单。'}
                  </p>
                  <div className="actions">
                    <button
                      type="button"
                      className="task-danger"
                      disabled={!canAct}
                      onClick={() => run({ kind: 'cancel', runId })}
                    >
                      确认取消
                    </button>
                    <button
                      type="button"
                      disabled={!canAct}
                      onClick={() => setConfirmCancel(false)}
                    >
                      继续保留
                    </button>
                  </div>
                </section>
              ) : (
                <>
                  <PlanContent task={task} />
                  {(canDecide || canCancel || canRetry) && (
                    <div className="actions task-actions">
                      {canDecide && (
                        <>
                          <button
                            className="primary"
                            type="button"
                            disabled={!canAct}
                            onClick={() => run({ kind: 'decision', runId, decision: 'approve' })}
                          >
                            批准并派发
                          </button>
                          <button
                            type="button"
                            disabled={!canAct}
                            onClick={() => run({ kind: 'decision', runId, decision: 'reject' })}
                          >
                            拒绝
                          </button>
                        </>
                      )}
                      {canCancel && (
                        <button
                          type="button"
                          className={pending ? 'task-quiet' : undefined}
                          disabled={!canAct}
                          onClick={() => setConfirmCancel(true)}
                        >
                          取消任务
                        </button>
                      )}
                      {canRetry && latest && (
                        <button
                          className="primary"
                          type="button"
                          disabled={!canAct}
                          onClick={() =>
                            run({
                              kind: 'retry',
                              runId,
                              executionId: latest.executionId,
                              key: crypto.randomUUID(),
                            })
                          }
                        >
                          重新执行
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
              {action.busy && <p role="status">正在处理操作…</p>}
              {failure && (
                <TaskActionFailure
                  failure={failure}
                  retry={() => run(failure.command)}
                  changeToken={changeToken}
                />
              )}
              <section className="task-executions" aria-labelledby="task-executions">
                <div className="task-rule-heading">
                  <h3 id="task-executions">执行记录</h3>
                  {(events.length > 0 || task.executions.length > 0) && (
                    <button
                      type="button"
                      className="task-quiet"
                      onClick={() => setSection('replay')}
                    >
                      历史回放
                    </button>
                  )}
                </div>
                <TaskAttempts task={task} />
              </section>
              <div className="task-trace-link">
                <button type="button" className="task-tinted" onClick={() => setSection('trace')}>
                  查看追踪
                </button>
              </div>
            </>
          )}
          {section === 'replay' && (
            <section className="task-history" aria-labelledby="task-replay-heading">
              <h3 id="task-replay-heading" tabIndex={-1}>
                历史回放
              </h3>
              <p className="task-hint">只读 · 按时间顺序记录</p>
              {eventError !== undefined && (
                <TaskReadFailure
                  error={eventError}
                  title="暂时无法加载后续事件"
                  refresh={refresh}
                />
              )}
              {eventError === undefined && !eventsLoaded && <p role="status">正在读取历史…</p>}
              {eventError === undefined && eventsLoaded && events.length === 0 && (
                <p className="muted">暂无历史事件。</p>
              )}
              <TaskReplay task={task} events={events} />
              <button type="button" onClick={() => setSection('detail')}>
                返回任务详情
              </button>
            </section>
          )}
          {section === 'trace' && (
            <section className="task-history" aria-labelledby="task-trace-heading">
              <h3 id="task-trace-heading" tabIndex={-1}>
                追踪详情
              </h3>
              <TaskTrace task={task} back={() => setSection('detail')} />
            </section>
          )}
        </>
      )}
    </article>
  );
}
