import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Stage12DesktopNote, Stage12EnterpriseReceipt } from '@mll/contracts';
import { ApiError } from './api';
import type { SyncApi } from './api';
import { EnterpriseAudit, EnterpriseBadge, enterpriseReceiptSource } from './EnterpriseReceipt';
import { formatTime } from './RunView';
import { noteLength, validNoteText } from './syncDraftStorage';
import { useSyncDraft } from './useSyncDraft';
import './enterprise.css';
import './sync-draft.css';

type Props = {
  api: SyncApi;
  workspaceId: string;
  native: boolean;
  openEnterprise?: () => void;
  changeToken?: () => void;
  onUnsavedChange?: (value: boolean) => void;
};

type ReceiptList = { api: SyncApi; receipts: Stage12EnterpriseReceipt[]; attempt: number };
type ListFailure = { api: SyncApi; attempt: number; error: unknown };

function permissionMessage(status?: number) {
  if (status === 401) return '访问令牌已失效。';
  if (status === 403) return '当前权限无法读取此记录。';
  if (status === 404) return '记录在当前工作区不可用。';
}

function ApprovalBadge({ receipt }: { receipt: Stage12EnterpriseReceipt }) {
  const approved = receipt.localStatus === 'approved';
  return (
    <EnterpriseBadge tone={approved ? 'success' : 'danger'}>
      {approved ? '已批准' : '已驳回'}
    </EnterpriseBadge>
  );
}

function DeliverySummary({ receipt }: { receipt: Stage12EnterpriseReceipt }) {
  const failures = receipt.deliveries.reduce(
    (total, { attempts }) =>
      total + attempts.filter(({ httpStatus }) => httpStatus < 200 || httpStatus >= 300).length,
    0,
  );
  const replayed = receipt.deliveries.some(
    ({ round, status }) => round > 1 && status === 'delivered',
  );
  return (
    <p className="muted">
      投递摘要&nbsp; 工作台已收到回执
      {failures > 0 ? ` · ${failures} 次失败，${replayed ? '重放成功' : '重试成功'}` : ''}
    </p>
  );
}

function ReceiptEditor({
  api,
  native,
  receipt,
  offline,
  setOffline,
  changeReceipt,
  changeToken,
  onUnsavedChange,
}: Pick<Props, 'api' | 'native' | 'changeToken' | 'onUnsavedChange'> & {
  receipt: Stage12EnterpriseReceipt;
  offline: boolean;
  setOffline: (value: boolean) => void;
  changeReceipt: () => void;
}) {
  const { workspaceId, eventId } = receipt;
  const { local, remote, busy, failure, outcome, pull, save, sync, resolve, exportRecord } =
    useSyncDraft(api, { workspaceId, eventId }, native, offline);
  const [input, setInput] = useState<{ value: string; baseVersion: number }>();
  const [merge, setMerge] = useState<{ value: string; version: number; key: string }>();
  const [view, setView] = useState<'note' | 'audit'>('note');
  const [receiptAudit, setReceiptAudit] = useState(false);
  const [confirmSwitch, setConfirmSwitch] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const mergeInput = useRef<HTMLTextAreaElement>(null);
  const auditButton = useRef<HTMLButtonElement>(null);
  const originalAuditButton = useRef<HTMLButtonElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const cancelSwitch = useRef<HTMLButtonElement>(null);
  const returnFrom = useRef<'switch' | 'receiptAudit' | undefined>(undefined);
  const titleId = useId();
  const inputId = useId();
  const hintId = useId();
  const access = failure?.access;
  const pending = local?.pending ?? null;
  const conflict = local?.conflict ?? null;
  const canWrite = remote?.canWrite && !access && !!local;
  const historical = !access && view === 'audit' && remote;
  const auditOutdated = !!remote && remote.version < (conflict?.version ?? local?.version ?? 0);
  const auditFailed = failure?.kind === 'audit';
  const auditLoading = busy === 'audit' || busy === 'pull';
  const phase = historical
    ? 'audit'
    : conflict && !access
      ? 'conflict'
      : remote && !access
        ? 'note'
        : 'pull';
  const editingMerge = !!conflict && !!pending && merge !== undefined && canWrite;
  const staleInput = !!input && (input.baseVersion !== local?.version || !!pending);
  const staleMerge =
    editingMerge && (merge.version !== conflict.version || merge.key !== pending.key);
  const hasUnsaved = merge !== undefined || (input !== undefined && input.value !== local?.text);
  const conflictAudit = remote?.version === conflict?.version ? remote?.audit.at(-1) : undefined;
  const focusedView = useRef(phase);

  useLayoutEffect(() => {
    onUnsavedChange?.(hasUnsaved);
  }, [hasUnsaved, onUnsavedChange]);

  useLayoutEffect(() => () => onUnsavedChange?.(false), [onUnsavedChange]);

  useLayoutEffect(() => {
    heading.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (focusedView.current !== phase) {
      if (focusedView.current === 'audit' && phase !== 'pull') auditButton.current?.focus();
      else heading.current?.focus();
      focusedView.current = phase;
    }
  }, [phase]);

  useLayoutEffect(() => {
    if (editingMerge) mergeInput.current?.focus();
  }, [editingMerge]);

  useLayoutEffect(() => {
    if (confirmSwitch) cancelSwitch.current?.focus();
  }, [confirmSwitch]);

  useLayoutEffect(() => {
    if (returnFrom.current === 'switch') changeButton.current?.focus();
    if (returnFrom.current === 'receiptAudit') originalAuditButton.current?.focus();
    returnFrom.current = undefined;
  }, [confirmSwitch, receiptAudit]);

  function change() {
    if (hasUnsaved) setConfirmSwitch(true);
    else changeReceipt();
  }

  const noteText = input?.value ?? local?.text ?? remote?.text ?? '';
  const status: [string, string] =
    busy === 'sync' || busy === 'conflict'
      ? ['正在同步', 'evidence']
      : !canWrite
        ? [local ? '只读' : '本机存储不可用', 'warning']
        : pending
          ? ['本机待同步', 'warning']
          : outcome === 'accepted'
            ? ['已采用云端', 'success']
            : outcome === 'synced' || local.version > 0
              ? ['已同步', 'success']
              : ['已拉取', 'success'];
  const actionsLocked = !!busy || confirmSwitch;
  const saveDisabled =
    actionsLocked || staleInput || !input || noteText === local?.text || !validNoteText(noteText);

  return (
    <>
      <section className="sync-draft-panel sync-draft-receipt" aria-labelledby={titleId}>
        <div className="sync-draft-row">
          <p className="muted">企业审批回执</p>
          <ApprovalBadge receipt={receipt} />
        </div>
        <h2 id={titleId}>{receipt.title}</h2>
        <p className="sync-draft-ids">
          {receipt.externalId} / {receipt.ticketId} · {enterpriseReceiptSource(receipt)}
        </p>
        <DeliverySummary receipt={receipt} />
      </section>

      {confirmSwitch && (
        <section className="sync-draft-panel" aria-label="更换回执前确认">
          <p>当前输入尚未保存。更换回执会丢弃这次输入。</p>
          <div className="sync-draft-actions">
            <button
              ref={cancelSwitch}
              type="button"
              onClick={() => {
                returnFrom.current = 'switch';
                setConfirmSwitch(false);
              }}
            >
              继续编辑
            </button>
            <button type="button" onClick={changeReceipt}>
              丢弃输入并更换
            </button>
          </div>
        </section>
      )}

      {historical ? (
        <section className="sync-draft-panel" aria-label="备注审计">
          <h2 ref={heading} tabIndex={-1}>
            备注审计
          </h2>
          <p className="muted">同一回执的备注版本与写入来源，按版本由旧到新排列。</p>
          {auditLoading ? (
            <p role="status">正在拉取备注审计…</p>
          ) : auditFailed ? (
            <p className="sync-draft-notice" data-tone="error" role="alert">
              无法拉取备注审计，请重试。
            </p>
          ) : auditOutdated ? (
            <p role="status">备注版本已更新。请联网拉取对应的审计记录。</p>
          ) : (
            <AuditList note={historical} deviceId={local?.deviceId} />
          )}
          <div className="sync-draft-actions">
            {!auditLoading && (auditOutdated || auditFailed) && (
              <button
                type="button"
                onClick={() => (offline ? setOffline(false) : void pull('audit'))}
              >
                {offline ? '恢复联网' : auditFailed ? '重试拉取审计' : '拉取最新审计'}
              </button>
            )}
            <button type="button" onClick={() => setView('note')}>
              返回备注
            </button>
            <button ref={originalAuditButton} type="button" onClick={() => setReceiptAudit(true)}>
              查看回执投递审计
            </button>
          </div>
          {receiptAudit && (
            <EnterpriseAudit
              receipt={receipt}
              close={() => {
                returnFrom.current = 'receiptAudit';
                setReceiptAudit(false);
              }}
            />
          )}
        </section>
      ) : (
        <section className="sync-draft-panel" aria-label="核对备注">
          <h2 ref={heading} tabIndex={-1}>
            {phase === 'conflict' ? '核对备注有新版本' : '核对备注'}
          </h2>

          {failure && (
            <div className="sync-draft-notice" data-tone="error" role="alert">
              <strong>
                {failure.changed ? '另一窗口已更新本机草稿' : failureTitle(failure.kind)}
              </strong>
              <p>
                {permissionMessage(access) ??
                  (failure.changed
                    ? '请查看最新的草稿状态后继续。'
                    : failureMessage(failure.kind, native))}
              </p>
              {access === 401 && changeToken && (
                <button type="button" onClick={changeToken}>
                  更换访问令牌
                </button>
              )}
            </div>
          )}

          {offline && (
            <div className="sync-draft-notice" data-tone="warning" role="status">
              <strong>此页处于模拟离线</strong>
              <p>可以保存到本机。恢复联网后可拉取和同步备注。</p>
            </div>
          )}

          {phase === 'conflict' && pending && conflict && (
            <>
              <p className="muted">联网时发现云端已更新。选择保留云端，或合并两份备注后再提交。</p>
              <div className="sync-draft-comparison">
                <div className="sync-draft-copy">
                  <div className="sync-draft-row">
                    <h3>本机草稿</h3>
                    <span className="sync-draft-base">基于 v{pending.baseVersion}</span>
                  </div>
                  <small className="muted">未同步</small>
                  <p>{pending.text}</p>
                </div>
                <div className="sync-draft-copy" data-source="cloud">
                  <div className="sync-draft-row">
                    <h3>云端备注</h3>
                    <span className="sync-draft-version">v{conflict.version}</span>
                  </div>
                  <small className="muted">
                    云端已更新
                    {conflictAudit ? ` · ${formatTime(conflictAudit.occurredAt)}` : ''}
                  </small>
                  <p>{conflict.text}</p>
                </div>
              </div>
              {!canWrite && <p className="muted">当前权限仅可查看备注和审计。</p>}
              {canWrite &&
                (editingMerge ? (
                  <form
                    className="sync-draft-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!actionsLocked && !staleMerge && validNoteText(merge.value))
                        void resolve(merge.value, () => {
                          setInput(undefined);
                          setMerge(undefined);
                        });
                    }}
                  >
                    <label htmlFor={inputId}>合并后的备注</label>
                    <textarea
                      id={inputId}
                      ref={mergeInput}
                      aria-describedby={hintId}
                      value={merge.value}
                      readOnly={actionsLocked}
                      onChange={(event) => setMerge({ ...merge, value: event.target.value })}
                    />
                    <p className="muted" id={hintId}>
                      最多 500 个字符，合并后先保存到本机。{noteLength(merge.value)} / 500
                    </p>
                    {staleMerge && (
                      <p className="sync-draft-notice" role="status">
                        对照版本已更新。请重新核对两份备注后继续合并。
                      </p>
                    )}
                    <div className="sync-draft-actions">
                      <button
                        type={staleMerge ? 'button' : 'submit'}
                        className="primary"
                        disabled={actionsLocked || (!staleMerge && !validNoteText(merge.value))}
                        onClick={
                          staleMerge
                            ? () =>
                                setMerge({
                                  ...merge,
                                  version: conflict.version,
                                  key: pending.key,
                                })
                            : undefined
                        }
                      >
                        {staleMerge ? '按当前版本继续合并' : '合并后保存'}
                      </button>
                      <button
                        type="button"
                        disabled={actionsLocked}
                        onClick={() => {
                          setMerge(undefined);
                          heading.current?.focus();
                        }}
                      >
                        取消合并
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="sync-draft-actions">
                    <button
                      type="button"
                      className="primary"
                      disabled={actionsLocked}
                      onClick={() =>
                        setMerge({
                          value: `${pending.text}\n\n${conflict.text}`,
                          version: conflict.version,
                          key: pending.key,
                        })
                      }
                    >
                      合并备注
                    </button>
                    <button
                      type="button"
                      disabled={actionsLocked}
                      onClick={() =>
                        void resolve(null, () => {
                          setInput(undefined);
                          setMerge(undefined);
                        })
                      }
                    >
                      保留云端
                    </button>
                  </div>
                ))}
            </>
          )}

          {phase === 'note' && (
            <>
              <p className="muted">本机存储 · {native ? 'Tauri SQLite' : '当前浏览器'}</p>
              <div className="sync-draft-row">
                <strong>
                  {pending ? '基于云端' : '云端'} v{local?.version ?? remote?.version}
                </strong>
                <EnterpriseBadge tone={status[1]}>{status[0]}</EnterpriseBadge>
              </div>
              {!canWrite && local && <p className="muted">当前权限仅可查看备注和审计。</p>}
              <form
                className="sync-draft-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (canWrite && !pending && !saveDisabled)
                    void save(noteText, () => setInput(undefined));
                }}
              >
                {canWrite && !pending && local ? (
                  <>
                    <label htmlFor={inputId}>核对备注内容</label>
                    <textarea
                      id={inputId}
                      aria-describedby={hintId}
                      placeholder="填写核对内容后可保存到本机。"
                      value={noteText}
                      readOnly={actionsLocked}
                      onChange={(event) =>
                        setInput({
                          value: event.target.value,
                          baseVersion: input?.baseVersion ?? local.version,
                        })
                      }
                    />
                  </>
                ) : (
                  <p className="sync-draft-copy sync-draft-text">
                    {pending?.text ?? (local?.text || remote?.text || '暂无备注。')}
                  </p>
                )}
                {canWrite && !pending && (
                  <p className="muted" id={hintId}>
                    最多 500 个字符。{noteLength(noteText)} / 500
                  </p>
                )}
                {staleInput && (
                  <div className="sync-draft-notice" data-tone="warning" role="status">
                    <p>当前回执已有更新。未保存的输入仍保留。</p>
                    {canWrite && !pending && local && (
                      <>
                        <p>当前版本内容：{local.text || '暂无备注。'}</p>
                        <button
                          type="button"
                          disabled={actionsLocked}
                          onClick={() => setInput({ ...input, baseVersion: local.version })}
                        >
                          按当前版本继续编辑
                        </button>
                      </>
                    )}
                  </div>
                )}
                {canWrite && (
                  <div className="sync-draft-actions">
                    {pending ? (
                      <button
                        type="button"
                        className="primary"
                        disabled={actionsLocked}
                        onClick={() => (offline ? setOffline(false) : void sync())}
                      >
                        {offline ? '恢复联网' : syncLabel(busy, failure?.kind === 'sync')}
                      </button>
                    ) : (
                      <button type="submit" className="primary" disabled={saveDisabled}>
                        {busy === 'save' ? '正在保存…' : '保存到本机'}
                      </button>
                    )}
                  </div>
                )}
              </form>
            </>
          )}

          {outcome && (
            <p className="sync-draft-feedback" role="status">
              {outcomeMessage[outcome]}
            </p>
          )}

          <div className={`sync-draft-actions${phase === 'pull' ? '' : ' sync-draft-tools'}`}>
            {(phase !== 'note' || !pending || !canWrite) &&
              (offline ? (
                <button type="button" disabled={actionsLocked} onClick={() => setOffline(false)}>
                  恢复联网
                </button>
              ) : (
                <button
                  type="button"
                  className={phase === 'pull' ? 'primary' : undefined}
                  disabled={actionsLocked}
                  onClick={() => void pull(view === 'audit' ? 'audit' : 'pull')}
                >
                  {auditLoading
                    ? '正在拉取…'
                    : failure?.kind === 'pull' || auditFailed
                      ? '重试拉取'
                      : '在线拉取'}
                </button>
              ))}
            {!offline && canWrite && phase === 'note' && (
              <button type="button" disabled={actionsLocked} onClick={() => setOffline(true)}>
                模拟断网
              </button>
            )}
            {remote && !access && (
              <button
                ref={auditButton}
                type="button"
                disabled={actionsLocked || editingMerge}
                onClick={() => {
                  setView('audit');
                  if (auditOutdated || auditFailed) void pull('audit');
                }}
              >
                查看审计
              </button>
            )}
            {native && local && !access && (
              <button
                type="button"
                disabled={actionsLocked || editingMerge}
                onClick={() => void exportRecord()}
              >
                导出核对记录
              </button>
            )}
            <button ref={changeButton} type="button" disabled={actionsLocked} onClick={change}>
              更换回执
            </button>
          </div>
        </section>
      )}
    </>
  );
}

function syncLabel(busy: string | undefined, failed: boolean) {
  if (busy === 'sync') return '正在同步…';
  if (busy === 'conflict') return '正在检查云端版本…';
  return failed ? '重试同步' : '同步到云端';
}

const outcomeMessage = {
  saved: '草稿已保存到本机。',
  synced: '核对备注已同步。',
  merged: '合并草稿已保存到本机，可以同步到云端。',
  accepted: '已保留云端版本。',
  exported: '核对记录已导出到应用数据目录。',
};

function failureTitle(kind: string) {
  switch (kind) {
    case 'pull':
      return '无法拉取核对备注';
    case 'audit':
      return '无法拉取备注审计';
    case 'sync':
      return '这次同步未确认';
    case 'resolve':
      return '未能处理版本冲突';
    case 'export':
      return '未能导出核对记录';
    case 'save':
      return '未能保存到本机';
    default:
      return '无法访问本机草稿';
  }
}

function failureMessage(kind: string, native: boolean) {
  switch (kind) {
    case 'pull':
    case 'audit':
      return native ? '检查工作台服务后重试拉取。' : '连接恢复后重试拉取。';
    case 'sync':
      return '草稿保留在本机。重试会继续提交同一次本地记录。';
    case 'export':
      return '检查应用数据目录的访问权限后重试。';
    default:
      return native ? '检查应用数据目录的访问权限后重试。' : '检查此站点的浏览器存储后重试。';
  }
}

function AuditList({ note, deviceId }: { note: Stage12DesktopNote; deviceId?: string }) {
  return note.audit.length === 0 ? (
    <p className="muted">暂无备注审计。</p>
  ) : (
    <ol className="sync-draft-audit">
      {note.audit.map((record) => (
        <li key={record.version}>
          <div className="sync-draft-audit-label">
            <EnterpriseBadge tone="evidence">v{record.version}</EnterpriseBadge>
            <strong>{record.deviceId === deviceId ? '本机设备' : '另一台设备'}</strong>
            <time className="muted" dateTime={record.occurredAt}>
              {new Date(record.occurredAt).toLocaleString('zh-CN')}
            </time>
          </div>
          <dl className="sync-draft-audit-ids">
            <dt>设备 ID</dt>
            <dd>
              <code>{record.deviceId}</code>
            </dd>
            <dt>请求 ID</dt>
            <dd>
              <code>{record.requestId}</code>
            </dd>
          </dl>
        </li>
      ))}
    </ol>
  );
}

function DraftWorkspace({
  api,
  workspaceId,
  native,
  openEnterprise,
  changeToken,
  onUnsavedChange,
}: Props) {
  const [list, setList] = useState<ReceiptList>();
  const [failure, setFailure] = useState<ListFailure>();
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState('');
  const [offline, setOffline] = useState(false);
  const receiptButtons = useRef(new Map<string, HTMLButtonElement>());
  const returnToPicker = useRef('');
  const pickerTitle = useId();

  const listError = failure?.api === api && failure.attempt === attempt ? failure : undefined;
  const loaded = list?.api === api && list.attempt === attempt && !listError;
  const receipts = loaded ? list.receipts : [];
  const receipt = receipts.find(({ eventId }) => eventId === selected);

  useEffect(() => {
    // 编辑中的回执使用备注接口检查权限，列表只在选择回执时刷新。
    if (offline || receipt) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api.getEnterprise(workspaceId, signal).then(
      ({ receipts }) => {
        if (signal.aborted) return;
        setList({
          api,
          attempt,
          receipts: receipts.filter(
            (receipt) => receipt.workspaceId === workspaceId && receipt.localStatus !== 'pending',
          ),
        });
        setFailure(undefined);
      },
      (error: unknown) => {
        if (!signal.aborted) setFailure({ api, attempt, error });
      },
    );
    return () => controller.abort();
  }, [api, attempt, offline, receipt, workspaceId]);

  useLayoutEffect(() => {
    if (!receipt && returnToPicker.current) {
      receiptButtons.current.get(returnToPicker.current)?.focus();
      returnToPicker.current = '';
    }
  }, [receipt]);

  return (
    <div className="sync-draft">
      {receipt ? (
        <ReceiptEditor
          key={receipt.eventId}
          api={api}
          receipt={receipt}
          native={native}
          offline={offline}
          setOffline={setOffline}
          changeReceipt={() => {
            returnToPicker.current = receipt.eventId;
            setSelected('');
          }}
          changeToken={changeToken}
          onUnsavedChange={onUnsavedChange}
        />
      ) : (
        <section className="sync-draft-panel sync-draft-picker" aria-labelledby={pickerTitle}>
          <h2 id={pickerTitle}>
            {loaded && !receipts.length ? '还没有可核对的回执' : '选择企业审批回执'}
          </h2>
          {listError ? (
            <div className="sync-draft-notice" data-tone="error" role="alert">
              <strong>无法加载审批回执</strong>
              <p>
                {permissionMessage(
                  listError.error instanceof ApiError ? listError.error.status : undefined,
                ) ?? '检查连接后重新加载。'}
              </p>
            </div>
          ) : !loaded ? (
            <p className="muted" role="status">
              正在加载已同步的回执…
            </p>
          ) : receipts.length ? (
            <>
              <p className="muted">选择一条工作台已收到的回执，再拉取它的备注。</p>
              <ul className="sync-draft-choices">
                {receipts.map((entry) => (
                  <li key={entry.eventId}>
                    <button
                      type="button"
                      ref={(node) => {
                        if (node) receiptButtons.current.set(entry.eventId, node);
                        else receiptButtons.current.delete(entry.eventId);
                      }}
                      className="sync-draft-choice"
                      onClick={() => setSelected(entry.eventId)}
                    >
                      <strong>{entry.title}</strong>
                      <span>
                        {entry.externalId} / {entry.ticketId} · {enterpriseReceiptSource(entry)} ·{' '}
                        {entry.localStatus === 'approved' ? '已批准' : '已驳回'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="muted">
              {native
                ? '在同一轮 Web 工作台的企业连接器完成审批投递，然后在此重新加载。'
                : '在企业连接器完成一条审批投递后，可以回到这里拉取。'}
            </p>
          )}
          <div className="sync-draft-actions">
            {openEnterprise && (
              <button type="button" onClick={openEnterprise}>
                打开企业连接器
              </button>
            )}
            {listError?.error instanceof ApiError &&
              listError.error.status === 401 &&
              changeToken && (
                <button type="button" onClick={changeToken}>
                  更换访问令牌
                </button>
              )}
            {offline ? (
              <button type="button" onClick={() => setOffline(false)}>
                恢复联网
              </button>
            ) : (
              <button
                type="button"
                disabled={!loaded && !listError}
                onClick={() => setAttempt(attempt + 1)}
              >
                重新加载
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

export function SyncDraft(props: Props) {
  return <DraftWorkspace key={`${props.native}:${props.workspaceId}`} {...props} />;
}
