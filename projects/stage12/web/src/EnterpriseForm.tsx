import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Stage12EnterpriseCreateRequest,
  Stage12EnterpriseDecision,
  Stage12EnterpriseScenario,
  Stage12TaskSummary,
} from '@mll/contracts';
import { ApiError } from './api';
import type { TaskApi } from './api';
import { enterpriseFailure } from './useEnterprise';
import type { EnterpriseFailure } from './useEnterprise';
import { taskErrorMessage, usePolling } from './useTaskData';
import { useDirtyReport } from './useDirtyReport';

export function EnterpriseError({
  failure,
  title,
  retryLabel,
  retry,
  changeToken,
  disabled,
}: {
  failure: EnterpriseFailure;
  title: string;
  retryLabel?: string;
  retry?: () => void;
  changeToken: () => void;
  disabled?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (now >= failure.retryAt) return;
    const timer = window.setTimeout(() => setNow(Date.now()), 250);
    return () => window.clearTimeout(timer);
  }, [failure.retryAt, now]);
  const seconds = Math.max(0, Math.ceil((failure.retryAt - now) / 1000));
  const error = failure.error instanceof ApiError ? failure.error : undefined;
  const auth = error?.status === 401;

  return (
    <div className="enterprise-error" role="alert">
      <strong>{title}</strong>
      <p>{taskErrorMessage(failure.error)}</p>
      {error?.requestId && <small>请求编号 {error.requestId}</small>}
      {seconds > 0 && <p>请等待 {seconds} 秒后重试。</p>}
      {auth ? (
        <button type="button" className="primary" onClick={changeToken}>
          更换演示凭据
        </button>
      ) : (
        retry &&
        retryLabel && (
          <button
            type="button"
            className="primary"
            disabled={disabled || seconds > 0}
            onClick={retry}
          >
            {retryLabel}
          </button>
        )
      )}
    </div>
  );
}

function Choices<T extends string>({
  name,
  legend,
  selected,
  options,
  onChange,
  disabled,
}: {
  name: string;
  legend: string;
  selected: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="enterprise-choices" disabled={disabled}>
      <legend>{legend}</legend>
      <div className="enterprise-options">
        {options.map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={value}
              checked={selected === value}
              onChange={() => onChange(value)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function EnterpriseForm({
  api,
  workspaceId,
  enabled,
  active,
  busy,
  pending,
  failure,
  submit,
  retry,
  back,
  changeToken,
  onDirtyChange,
}: {
  api: Pick<TaskApi, 'listTasks'>;
  workspaceId: string;
  enabled: boolean;
  active: boolean;
  busy: boolean;
  pending?: Stage12EnterpriseCreateRequest;
  failure?: EnterpriseFailure;
  submit: (body: Stage12EnterpriseCreateRequest) => void;
  retry: () => void;
  back: () => void;
  changeToken: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [source, setSource] = useState<'example' | 'task'>(pending?.runId ? 'task' : 'example');
  const [runId, setRunId] = useState(pending?.runId ?? '');
  const [decision, setDecision] = useState<Stage12EnterpriseDecision>(
    pending?.decision ?? 'APPROVED',
  );
  const [scenario, setScenario] = useState<Stage12EnterpriseScenario>(
    pending?.scenario ?? 'normal',
  );
  const [tasks, setTasks] = useState<Stage12TaskSummary[]>();
  const [tasksFailure, setTasksFailure] = useState<EnterpriseFailure>();
  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const { tasks: list } = await api.listTasks(workspaceId, signal);
        if (!signal.aborted) {
          setTasks(
            list.filter(
              (task) =>
                task.workspaceId === workspaceId && task.status === 'succeeded' && task.ticketId,
            ),
          );
          setTasksFailure(undefined);
        }
      } catch (error) {
        if (!signal.aborted) setTasksFailure(enterpriseFailure(error));
      }
      return undefined;
    },
    [api, workspaceId],
  );
  // 待确认的提交已存进 sessionStorage，切换空间后还能继续。
  useDirtyReport(
    !pending &&
      (source !== 'example' || runId !== '' || decision !== 'APPROVED' || scenario !== 'normal'),
    onDirtyChange,
  );
  const refreshTasks = usePolling(load, active && source === 'task');

  useEffect(() => {
    if (active) heading.current?.focus();
  }, [active]);

  const selectedTask =
    tasks?.find((task) => task.runId === runId) ??
    (!runId && tasks?.length === 1 ? tasks[0] : undefined);
  const locked = !enabled || busy || Boolean(pending);
  const validSource = source === 'example' || Boolean(selectedTask && !tasksFailure);

  return (
    <form
      className="enterprise-panel enterprise-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!locked && validSource) {
          submit({
            workspaceId,
            runId: source === 'example' ? null : (selectedTask?.runId ?? null),
            decision,
            scenario,
          });
        }
      }}
    >
      <h2 ref={heading} tabIndex={-1}>
        新建投递
      </h2>
      <Choices
        name="enterprise-source"
        legend="工单来源"
        selected={source}
        options={[
          ['example', '示例工单'],
          ['task', '已完成工单'],
        ]}
        onChange={setSource}
        disabled={locked}
      />
      {source === 'example' ? (
        <div className="enterprise-source">
          <small>已选示例工单</small>
          <p>WO-1001 上海住宿超标复核</p>
        </div>
      ) : (
        <div className="enterprise-source">
          {tasksFailure ? (
            <EnterpriseError
              failure={tasksFailure}
              title="暂时无法读取已完成工单"
              retryLabel="重新加载工单"
              retry={refreshTasks}
              changeToken={changeToken}
            />
          ) : !tasks ? (
            <p role="status">正在读取已完成工单…</p>
          ) : tasks.length === 0 ? (
            <p>当前工作区暂无已完成并生成编号的工单。</p>
          ) : (
            <>
              {(tasks.length > 1 || (pending && !selectedTask)) && (
                <label>
                  选择已完成工单
                  <select
                    value={runId}
                    disabled={locked}
                    onChange={(event) => setRunId(event.currentTarget.value)}
                  >
                    <option value="">请选择工单</option>
                    {tasks.map((task) => (
                      <option key={task.runId} value={task.runId}>
                        {task.ticketId} {task.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {selectedTask && (
                <div>
                  <small>已选任务中心工单</small>
                  <p>
                    {selectedTask.ticketId} {selectedTask.title}
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      )}
      <Choices
        name="enterprise-decision"
        legend="企业审批结果"
        selected={decision}
        options={[
          ['APPROVED', '已批准'],
          ['REJECTED', '已驳回'],
        ]}
        onChange={setDecision}
        disabled={locked}
      />
      <Choices
        name="enterprise-scenario"
        legend="投递模式"
        selected={scenario}
        options={[
          ['normal', '正常'],
          ['fail_once', '首次失败'],
          ['always_fail', '持续失败'],
        ]}
        onChange={setScenario}
        disabled={locked}
      />
      <p className="muted enterprise-form-hint">企业系统先给出审批结果，工作台随后接收回执。</p>
      {failure && (
        <EnterpriseError
          failure={failure}
          title="暂时无法提交投递"
          retryLabel={pending && failure.retryable ? '重试提交' : undefined}
          retry={retry}
          disabled={!enabled || busy}
          changeToken={changeToken}
        />
      )}
      {pending && !busy && !failure && (
        <p className="enterprise-access" role="status">
          上次提交结果尚未确认，可以继续提交原请求。
        </p>
      )}
      <div className="actions enterprise-form-actions">
        {pending && !failure ? (
          <button className="primary" type="button" disabled={!enabled || busy} onClick={retry}>
            {busy ? '正在提交…' : '重试提交'}
          </button>
        ) : (
          !pending && (
            <button type="submit" className="primary" disabled={locked || !validSource}>
              模拟企业回调
            </button>
          )
        )}
        <button type="button" disabled={busy} onClick={back}>
          取消
        </button>
      </div>
    </form>
  );
}
