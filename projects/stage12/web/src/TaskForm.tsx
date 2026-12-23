import { useEffect, useState } from 'react';
import type { Stage12TaskCreateRequest, Stage12TaskScenario } from '@mll/contracts';
import { ApiError } from './api';
import { taskErrorMessage } from './useTaskData';
import type { TaskActionError } from './useTaskAction';
import { useDirtyReport } from './useDirtyReport';

export const taskScenarios: Record<Stage12TaskScenario, string> = {
  normal: '正常',
  timeout_once: '首次超时',
  always_fail: '持续失败',
  slow: '慢任务',
};

export function TaskActionFailure({
  failure,
  retry,
  changeToken,
  retryDisabled,
}: {
  failure: TaskActionError;
  retry: () => void;
  changeToken: () => void;
  retryDisabled?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (now >= failure.retryAt) return;
    const timer = window.setTimeout(() => setNow(Date.now()), 300);
    return () => window.clearTimeout(timer);
  }, [failure.retryAt, now]);
  const seconds = Math.max(0, Math.ceil((failure.retryAt - now) / 1000));
  const apiError = failure.error instanceof ApiError ? failure.error : undefined;

  return (
    <div className="task-notice" data-tone="warning" role="alert">
      <strong>{failure.command.kind === 'create' ? '暂时无法提交计划' : '操作未完成'}</strong>
      <p>
        {failure.command.kind === 'create' && apiError?.code === 'idempotency_conflict'
          ? '填写内容与原计划不一致，请核对标题、说明和演示模式。'
          : taskErrorMessage(failure.error)}
      </p>
      {apiError?.requestId && <small>请求编号 {apiError.requestId}</small>}
      {seconds > 0 && <p>请等待 {seconds} 秒后重试。</p>}
      <div className="actions">
        {apiError?.status === 401 && (
          <button type="button" onClick={changeToken}>
            更换演示凭据
          </button>
        )}
        {failure.retryable && (
          <button type="button" onClick={retry} disabled={seconds > 0 || retryDisabled}>
            {failure.command.kind === 'create' ? '重试提交' : '重试操作'}
          </button>
        )}
      </div>
    </div>
  );
}

export function TaskForm({
  workspaceId,
  canWrite,
  busy,
  continuing,
  failure,
  submit,
  retry,
  clearError,
  back,
  changeToken,
  onDirtyChange,
}: {
  workspaceId: string;
  canWrite: boolean;
  busy: boolean;
  continuing: boolean;
  failure?: TaskActionError;
  submit: (body: Stage12TaskCreateRequest) => void;
  retry: () => void;
  clearError: () => void;
  back: () => void;
  changeToken: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const submitted = failure?.command.kind === 'create' ? failure.command.body : undefined;
  const [initial] = useState(() => ({
    title: submitted?.title ?? (continuing ? '' : '上海住宿超标复核'),
    description:
      submitted?.description ?? (continuing ? '' : '每晚 680 元，超过上限 30 元，请补充说明。'),
    scenario: submitted?.scenario ?? 'normal',
  }));
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [scenario, setScenario] = useState<Stage12TaskScenario>(initial.scenario);
  const [fieldError, setFieldError] = useState('');
  const locked = busy || Boolean(failure?.retryable);
  useDirtyReport(
    title !== initial.title ||
      description !== initial.description ||
      scenario !== initial.scenario ||
      Boolean(submitted),
    onDirtyChange,
  );
  const titleText = title.trim();
  const descriptionText = description.trim();

  return (
    <div className="task-form">
      <div>
        <h2 id="task-form-heading" tabIndex={-1}>
          {continuing ? '继续提交工单计划' : '新建工单计划'}
        </h2>
        <p className="muted">
          {continuing && !failure?.retryable
            ? '请重填原计划的标题、说明和演示模式，再用原请求继续提交。'
            : '计划批准后创建本地模拟工单。'}
        </p>
      </div>
      <form
        className="entry-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canWrite || locked) return;
          if (
            !titleText ||
            !descriptionText ||
            Array.from(titleText).length > 80 ||
            Array.from(descriptionText).length > 500
          ) {
            setFieldError('工单标题需填写 1～80 个字符，说明需填写 1～500 个字符。');
            return;
          }
          submit({ workspaceId, title: titleText, description: descriptionText, scenario });
        }}
      >
        <label htmlFor="task-title">工单标题</label>
        <input
          id="task-title"
          value={title}
          required
          disabled={!canWrite || locked}
          onChange={(event) => {
            setTitle(event.currentTarget.value);
            clearError();
            setFieldError('');
          }}
        />
        <label htmlFor="task-description">工单说明</label>
        <textarea
          id="task-description"
          value={description}
          rows={2}
          required
          disabled={!canWrite || locked}
          onChange={(event) => {
            setDescription(event.currentTarget.value);
            clearError();
            setFieldError('');
          }}
        />
        <fieldset className="task-modes" disabled={!canWrite || locked}>
          <legend>演示模式</legend>
          <div>
            {Object.entries(taskScenarios).map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="scenario"
                  value={value}
                  checked={scenario === value}
                  onChange={() => {
                    setScenario(value as Stage12TaskScenario);
                    clearError();
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {fieldError && <p role="alert">{fieldError}</p>}
        {failure && (
          <TaskActionFailure
            failure={failure}
            retry={retry}
            changeToken={changeToken}
            retryDisabled={!canWrite || busy}
          />
        )}
        <div className="actions">
          {!failure?.retryable && (
            <button className="primary" type="submit" disabled={!canWrite || locked}>
              {busy ? '正在生成计划…' : continuing ? '继续提交原计划' : '生成工单计划'}
            </button>
          )}
          <button type="button" className="task-quiet" disabled={busy} onClick={back}>
            {continuing ? '返回任务列表' : '取消'}
          </button>
        </div>
      </form>
    </div>
  );
}
