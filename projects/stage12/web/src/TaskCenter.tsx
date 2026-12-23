import { useEffect, useImperativeHandle, useState } from 'react';
import type { Ref } from 'react';
import type { Stage12Task, Stage12TaskSummary } from '@mll/contracts';
import type { TaskApi } from './api';
import { TaskDetail, TaskReadFailure, taskStatusLabels } from './TaskDetail';
import { TaskForm } from './TaskForm';
import { useTaskAction } from './useTaskAction';
import { useTaskListing } from './useTaskData';
import './tasks.css';

const dateLabel = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
const timeLabel = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function taskTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '—';
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return timeLabel.format(date);
  if (date.toDateString() === yesterday.toDateString()) return '昨天';
  return dateLabel.format(date);
}

function TaskList({
  tasks,
  selected,
  busy,
  open,
}: {
  tasks: Stage12TaskSummary[];
  selected: string;
  busy: boolean;
  open: (id: string) => void;
}) {
  return (
    <section className="task-list" aria-labelledby="task-list-heading">
      <h2 id="task-list-heading" tabIndex={-1}>
        任务列表
      </h2>
      <ul>
        {tasks.map((task) => (
          <li key={task.runId}>
            <button
              type="button"
              aria-current={task.runId === selected ? 'true' : undefined}
              disabled={busy}
              onClick={() => open(task.runId)}
            >
              <strong>{task.title}</strong>
              <time dateTime={task.updatedAt} title={task.updatedAt}>
                {taskTime(task.updatedAt)}
              </time>
              <small>{taskStatusLabels[task.status]}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function TaskCenter({
  api,
  workspaceId,
  active,
  changeToken,
  onDirtyChange,
  ref,
}: {
  api: TaskApi;
  workspaceId: string;
  active: boolean;
  changeToken: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  ref?: Ref<{ returnToList: () => void }>;
}) {
  const [selected, setSelected] = useState('');
  const [initial, setInitial] = useState<Stage12Task>();
  const [creating, setCreating] = useState(false);
  const action = useTaskAction(api, workspaceId);
  const { listing, error, refresh, upsert } = useTaskListing(
    api,
    workspaceId,
    active && !action.busy,
  );
  const failure = action.failures[''];
  const canWrite = listing?.canWrite ?? false;
  const canApprove = listing?.canApprove ?? false;
  const empty = listing?.tasks.length === 0 && !selected && !creating;
  const screen = creating ? 'form' : selected ? 'detail' : 'list';
  const continuing = Boolean(action.createKey);
  const createLabel = continuing ? '继续提交工单计划' : '新建工单计划';

  function transition(runId = '', seed?: Stage12Task) {
    setCreating(false);
    setSelected(runId);
    setInitial(seed);
  }

  useImperativeHandle(
    ref,
    () => ({
      returnToList() {
        if (!action.busy) transition();
      },
    }),
    [action.busy],
  );

  useEffect(() => {
    if (!active) return;
    if (screen === 'form') document.getElementById('task-form-heading')?.focus();
    if (screen === 'list') document.getElementById('task-center-heading')?.focus();
  }, [active, screen]);

  function begin() {
    if (!canWrite || action.busy || creating) return;
    setCreating(true);
  }

  function created(task: Stage12Task) {
    upsert(task);
    transition(task.runId, task);
  }

  return (
    <div className="view task-center" data-screen={screen}>
      <header className="task-center-heading">
        <div>
          <h1 id="task-center-heading" tabIndex={-1}>
            任务中心
          </h1>
          <p className="muted">审批并跟踪本地工单的执行结果。</p>
        </div>
        {listing && !empty && (
          <>
            <button
              type="button"
              className="primary task-create"
              disabled={!canWrite || action.busy || creating}
              onClick={begin}
            >
              {createLabel}
            </button>
            {!canWrite && !canApprove && <span className="badge task-readonly">只读工作区</span>}
          </>
        )}
      </header>
      {!listing &&
        !creating &&
        !selected &&
        (error === undefined ? (
          <section className="panel task-placeholder" role="status">
            <h2>正在加载任务</h2>
            <p className="muted">正在获取任务及最新状态。</p>
            <div className="task-loading-lines" aria-hidden="true">
              <span />
              <span />
            </div>
          </section>
        ) : (
          <TaskReadFailure error={error} title="任务列表暂时无法加载" refresh={refresh} />
        ))}
      {listing && error !== undefined && !creating && !selected && (
        <TaskReadFailure error={error} title="暂时无法刷新任务列表" refresh={refresh} />
      )}
      {screen === 'list' && continuing && canWrite && (
        <section className="task-notice" data-tone="warning">
          <strong>上次提交尚未确认</strong>
          <p>请先核对任务列表。已找到原计划时可以结束恢复，以后可再新建计划。</p>
          <button type="button" disabled={action.busy} onClick={action.finishCreateRecovery}>
            结束恢复
          </button>
        </section>
      )}
      {empty && (
        <section className="panel task-placeholder task-empty">
          <h2>暂无任务</h2>
          {canWrite ? (
            <>
              <p className="muted">提交计划 → 人工审批 → 查看执行记录</p>
              <p className="muted">示例工单「上海住宿超标复核」</p>
              <button type="button" className="primary" onClick={begin}>
                {createLabel}
              </button>
            </>
          ) : (
            <p className="muted">
              {canApprove
                ? '此工作区暂无可查看的任务。'
                : '当前凭据为只读。此工作区暂无可查看的任务。'}
            </p>
          )}
        </section>
      )}
      {(creating || selected || (listing && listing.tasks.length > 0)) && (
        <div className="task-layout">
          {!creating && listing && (
            <TaskList
              tasks={listing.tasks}
              selected={selected}
              busy={action.busy}
              open={transition}
            />
          )}
          {creating ? (
            <div className="task-form-wrap">
              <button
                type="button"
                className="mobile-only task-return"
                disabled={action.busy}
                onClick={() => transition()}
              >
                返回任务列表
              </button>
              <TaskForm
                workspaceId={workspaceId}
                canWrite={canWrite}
                busy={action.busy}
                continuing={continuing}
                failure={failure}
                submit={(body) =>
                  void action.perform(
                    { kind: 'create', body, key: action.createKey ?? crypto.randomUUID() },
                    created,
                  )
                }
                retry={() => canWrite && failure && void action.perform(failure.command, created)}
                clearError={() => action.clear('')}
                back={() => transition(selected)}
                changeToken={changeToken}
                onDirtyChange={onDirtyChange}
              />
            </div>
          ) : selected ? (
            <TaskDetail
              key={selected}
              api={api}
              runId={selected}
              initial={initial?.runId === selected ? initial : undefined}
              active={active}
              canWrite={canWrite}
              canApprove={canApprove}
              action={action}
              onTaskUpdate={upsert}
              back={() => transition()}
              changeToken={changeToken}
            />
          ) : (
            <section className="panel task-placeholder task-unselected">
              <h2>选择一项任务</h2>
              <p className="muted">
                {canWrite || canApprove
                  ? '查看审批结果、工单凭据与每次执行尝试。'
                  : '当前凭据为只读，可以查看任务结果与历史。'}
              </p>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
