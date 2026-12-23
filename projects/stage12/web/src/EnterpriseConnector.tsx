import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Stage12EnterpriseDelivery, Stage12EnterpriseReceipt } from '@mll/contracts';
import type { EnterpriseApi, TaskApi } from './api';
import { EnterpriseError, EnterpriseForm } from './EnterpriseForm';
import {
  EnterpriseAudit,
  EnterpriseBadge,
  enterpriseDeliveryStatus,
  enterpriseReceiptSource,
  EnterpriseReceiptView,
  EnterpriseReplay,
} from './EnterpriseReceipt';
import { formatTime } from './RunView';
import { useEnterprise } from './useEnterprise';
import type { EnterpriseCommand } from './useEnterprise';
import './enterprise.css';

type ReplayCommand = Extract<EnterpriseCommand, { kind: 'replay' }>;

function savedSelection(workspaceId: string) {
  try {
    return window.sessionStorage.getItem(`stage12:enterprise:selected:${workspaceId}`) ?? '';
  } catch {
    return '';
  }
}

function History({
  receipts,
  selected,
  select,
}: {
  receipts: Stage12EnterpriseReceipt[];
  selected: string;
  select: (id: string) => void;
}) {
  return (
    <section
      className="enterprise-panel enterprise-history"
      aria-labelledby="enterprise-history-title"
    >
      <h2 id="enterprise-history-title">历史回执</h2>
      <ul>
        {receipts.map((receipt) => (
          <li key={receipt.eventId}>
            <button
              type="button"
              aria-current={receipt.eventId === selected ? 'true' : undefined}
              onClick={() => select(receipt.eventId)}
              className="enterprise-history-row"
            >
              <span>
                {receipt.externalId} · {enterpriseReceiptSource(receipt)}{' '}
                <time dateTime={receipt.createdAt}>{formatTime(receipt.createdAt)}</time>
              </span>
              {receipt.eventId === selected ? (
                <small>{enterpriseDeliveryStatus(receipt).label} · 当前</small>
              ) : (
                <span className="enterprise-history-action">查看回执</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function EnterpriseConnector({
  api,
  workspaceId,
  active,
  back,
  changeToken,
  onDirtyChange,
}: {
  api: EnterpriseApi & Pick<TaskApi, 'listTasks'>;
  workspaceId: string;
  active: boolean;
  back: () => void;
  changeToken: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { overview, readFailure, writeFailure, pendingCreate, busy, refresh, perform } =
    useEnterprise(api, workspaceId, active);
  const [selected, setSelected] = useState(() => savedSelection(workspaceId));
  const [creating, setCreating] = useState(false);
  const [audit, setAudit] = useState(false);
  const [confirm, setConfirm] = useState<{
    command: ReplayCommand;
    delivery: Stage12EnterpriseDelivery;
  }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const receiptHeading = useRef<HTMLHeadingElement>(null);
  const newDelivery = useRef<HTMLButtonElement>(null);
  const replayButton = useRef<HTMLButtonElement>(null);
  const auditButton = useRef<HTMLButtonElement>(null);
  const focusAfterRender = useRef<'new' | 'receipt' | 'replay' | 'audit' | undefined>(undefined);
  const receipts = overview?.receipts ?? [];
  const connector = overview?.connector;
  const receipt = receipts.find(({ eventId }) => eventId === selected) ?? receipts[0];
  const canWrite = Boolean(overview?.canWrite);
  const canReplay = Boolean(overview?.canReplay);
  const readAvailable = !readFailure;
  const activeDelivery = receipt?.deliveries.at(-1);
  const delivering =
    activeDelivery?.status === 'pending' || activeDelivery?.status === 'retry_wait';
  const connectError = writeFailure?.command.kind === 'connect' ? writeFailure : undefined;
  const createError = writeFailure?.command.kind === 'create' ? writeFailure : undefined;
  const replayError =
    writeFailure?.command.kind === 'replay' && writeFailure.command.key === confirm?.command.key
      ? writeFailure
      : undefined;

  useEffect(() => {
    if (active) heading.current?.focus();
  }, [active]);

  useLayoutEffect(() => {
    if (!active || !focusAfterRender.current) return;
    const refs = {
      new: newDelivery,
      receipt: receiptHeading,
      replay: replayButton,
      audit: auditButton,
    };
    (refs[focusAfterRender.current].current ?? receiptHeading.current ?? heading.current)?.focus();
    focusAfterRender.current = undefined;
  });

  function remember(id: string) {
    setSelected(id);
    try {
      window.sessionStorage.setItem(`stage12:enterprise:selected:${workspaceId}`, id);
    } catch {
      // 页面存储不可用时在当前会话里保留回执选择。
    }
  }

  function select(id: string) {
    if (id === selected) {
      receiptHeading.current?.focus();
    } else {
      focusAfterRender.current = 'receipt';
      remember(id);
    }
  }

  function created(id?: string) {
    setCreating(false);
    if (id) select(id);
  }

  function openReplay(delivery: Stage12EnterpriseDelivery) {
    if (!receipt || !canReplay || !readAvailable) return;
    remember(receipt.eventId);
    const failed = writeFailure?.command;
    const command: ReplayCommand =
      failed?.kind === 'replay' &&
      failed.eventId === receipt.eventId &&
      failed.body.deliveryId === delivery.deliveryId &&
      writeFailure?.retryable
        ? failed
        : {
            kind: 'replay',
            eventId: receipt.eventId,
            body: { workspaceId, deliveryId: delivery.deliveryId },
            key: crypto.randomUUID(),
          };
    setConfirm({ command, delivery });
  }

  const matchingRound = confirm?.command.body.deliveryId === activeDelivery?.deliveryId;
  return (
    <section className="view enterprise" aria-labelledby="enterprise-title">
      <div className="enterprise-row">
        <h1 id="enterprise-title" ref={heading} tabIndex={-1}>
          企业连接器
        </h1>
        {connector && <EnterpriseBadge tone="success">已连接</EnterpriseBadge>}
      </div>
      <div className="enterprise-row enterprise-connection">
        <p className="muted">
          {connector?.name ?? (readFailure ? '连接状态暂不可用' : '尚未连接企业')}
        </p>
        {connector && canWrite && !creating && (!delivering || pendingCreate) && (
          <button
            ref={newDelivery}
            type="button"
            disabled={busy || !readAvailable}
            onClick={() => setCreating(true)}
          >
            {pendingCreate ? '继续提交投递' : '新建投递'}
          </button>
        )}
      </div>
      {readFailure && (
        <section className="enterprise-panel">
          <EnterpriseError
            failure={readFailure}
            title="暂时无法读取企业连接"
            retryLabel="重新加载"
            retry={refresh}
            changeToken={changeToken}
          />
        </section>
      )}
      {!overview && !readFailure && (
        <section className="enterprise-panel" role="status">
          <h2>正在读取企业连接</h2>
          <p className="muted">正在加载连接信息和回执。</p>
        </section>
      )}
      {overview && !canWrite && <p className="enterprise-access">当前账号仅可查看回执与审计。</p>}
      {overview && !connector && (
        <section className="enterprise-panel enterprise-connect">
          <h2>连接华东审批中心</h2>
          <p className="muted">连接后可接收企业审批回执，并在工作台查看投递记录。</p>
          <small className="muted">使用演示环境完成服务端连接。</small>
          {canWrite && (!connectError?.retryable || busy) && (
            <button
              type="button"
              className="primary"
              disabled={busy || !readAvailable}
              onClick={() => void perform({ kind: 'connect', key: crypto.randomUUID() })}
            >
              {busy ? '正在连接…' : '连接演示企业'}
            </button>
          )}
          {connectError && (
            <EnterpriseError
              failure={connectError}
              title="企业连接未完成"
              retryLabel={connectError.retryable ? '重试连接' : undefined}
              retry={() => void perform(connectError.command)}
              changeToken={changeToken}
              disabled={!readAvailable || busy}
            />
          )}
        </section>
      )}
      {connector && creating && (
        <EnterpriseForm
          api={api}
          active={active}
          workspaceId={workspaceId}
          enabled={canWrite && readAvailable}
          busy={busy}
          pending={pendingCreate?.body}
          failure={createError}
          submit={(body) =>
            void perform({ kind: 'create', body, key: crypto.randomUUID() }, created)
          }
          retry={() => {
            if (pendingCreate) void perform(pendingCreate, created);
          }}
          changeToken={changeToken}
          onDirtyChange={onDirtyChange}
          back={() => {
            focusAfterRender.current = 'new';
            setCreating(false);
          }}
        />
      )}
      {connector && !creating && !receipt && (
        <section className="enterprise-panel">
          <h2>还没有回执</h2>
          <p className="muted">
            {canWrite
              ? '新建一条投递，查看企业审批结果如何同步到工作台。'
              : '此工作区暂无可查看的回执。'}
          </p>
        </section>
      )}
      {connector && !creating && receipt && (
        <>
          <EnterpriseReceiptView
            receipt={receipt}
            canReplay={canReplay}
            busy={busy || !readAvailable}
            openReplay={openReplay}
            openAudit={() => {
              remember(receipt.eventId);
              setAudit(true);
            }}
            auditRef={auditButton}
            headingRef={receiptHeading}
            replayRef={replayButton}
          />
          {receipts.length > 1 && (
            <History receipts={receipts} selected={receipt.eventId} select={select} />
          )}
          <button className="mobile-only enterprise-mobile-back" type="button" onClick={back}>
            返回工作台
          </button>
          {audit && (
            <EnterpriseAudit
              receipt={receipt}
              close={() => {
                focusAfterRender.current = 'audit';
                setAudit(false);
              }}
            />
          )}
          {confirm && (
            <EnterpriseReplay
              receipt={receipt}
              delivery={confirm.delivery}
              failure={replayError}
              busy={busy}
              permitted={
                canReplay && readAvailable && (Boolean(replayError?.retryable) || matchingRound)
              }
              close={() => {
                if (!busy) {
                  focusAfterRender.current = 'replay';
                  setConfirm(undefined);
                }
              }}
              submit={() =>
                void perform(confirm.command, () => {
                  focusAfterRender.current = 'receipt';
                  setConfirm(undefined);
                })
              }
              changeToken={changeToken}
            />
          )}
        </>
      )}
    </section>
  );
}
