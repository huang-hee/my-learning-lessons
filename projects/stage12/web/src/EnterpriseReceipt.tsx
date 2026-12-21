import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, Ref } from 'react';
import type { Stage12EnterpriseDelivery, Stage12EnterpriseReceipt } from '@mll/contracts';
import { formatTime } from './RunView';
import { EnterpriseError } from './EnterpriseForm';
import type { EnterpriseFailure } from './useEnterprise';

export function enterpriseReceiptSource({ runId }: Pick<Stage12EnterpriseReceipt, 'runId'>) {
  return runId ? '任务中心工单' : '示例工单';
}

export function enterpriseDeliveryStatus(receipt: Stage12EnterpriseReceipt) {
  switch (receipt.deliveries.at(-1)?.status) {
    case 'dead_letter':
      return { label: '已进入死信', tone: 'danger' };
    case 'retry_wait':
      return { label: '等待重试', tone: 'warning' };
    case 'delivered':
      return { label: receipt.localStatus === 'pending' ? '已投递' : '已同步', tone: 'success' };
    default:
      return { label: receipt.deliveries.length > 1 ? '重放中' : '投递中', tone: 'evidence' };
  }
}

function successful(httpStatus: number) {
  return httpStatus >= 200 && httpStatus < 300;
}

function receiptNote(receipt: Stage12EnterpriseReceipt, canReplay: boolean) {
  const latest = receipt.deliveries.at(-1);
  const attempts = latest?.attempts.length ?? 0;
  if (latest?.status === 'delivered') {
    if (receipt.localStatus === 'pending') {
      return { title: '企业回执已投递', detail: '正在等待工作台确认同步状态。', tone: 'evidence' };
    }
    if (latest.round > 1) {
      const failures =
        receipt.deliveries[0]?.attempts.filter((attempt) => !successful(attempt.httpStatus))
          .length ?? 0;
      return {
        title: '重放成功，工作台已同步',
        detail: `保留首次投递的 ${failures} 条失败记录。`,
        tone: 'success',
      };
    }
    if (attempts > 1) {
      return { title: '自动重试后已同步', detail: '先前的失败记录已保留。', tone: 'success' };
    }
    return { title: '工作台已收到回执', detail: '工作台工单已同步企业审批结果。', tone: 'success' };
  }
  if (latest?.status === 'dead_letter') {
    const detail = `${latest.round === 1 ? '自动投递' : '本轮重放'}已失败 ${attempts} 次。`;
    return {
      title: '工作台暂时无法接收回执',
      detail: `${detail}${canReplay ? '可重放原回执，企业审批结果会保留。' : '企业审批结果已保留。'}`,
      tone: 'failure',
    };
  }
  if (latest?.status === 'retry_wait') {
    return {
      title: '工作台暂时无法接收回执',
      detail: `第 ${attempts} 次投递失败，正在等待自动重试。`,
      tone: 'failure',
    };
  }
  return receipt.deliveries.length > 1
    ? { title: '正在重放原回执', detail: '先前的投递记录已保留。', tone: 'evidence' }
    : { title: '企业回执已生成', detail: '正在等待第一次自动投递。', tone: 'evidence' };
}

export function EnterpriseBadge({ tone, children }: { tone: string; children: ReactNode }) {
  return (
    <span className="enterprise-badge" data-tone={tone}>
      {children}
    </span>
  );
}

function Order({
  label,
  number,
  status,
}: {
  label: string;
  number: string;
  status: 'pending' | 'approved' | 'rejected';
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="enterprise-order-id">
        <span>{number}</span>
      </dd>
      <dd>
        <EnterpriseBadge
          tone={status === 'pending' ? 'warning' : status === 'approved' ? 'success' : 'danger'}
        >
          {status === 'pending' ? '待同步' : status === 'approved' ? '已批准' : '已驳回'}
        </EnterpriseBadge>
      </dd>
    </div>
  );
}

export function EnterpriseReceiptView({
  receipt,
  canReplay,
  busy,
  openReplay,
  openAudit,
  headingRef,
  replayRef,
  auditRef,
}: {
  receipt: Stage12EnterpriseReceipt;
  canReplay: boolean;
  busy: boolean;
  openReplay: (delivery: Stage12EnterpriseDelivery) => void;
  openAudit: () => void;
  headingRef: Ref<HTMLHeadingElement>;
  replayRef: Ref<HTMLButtonElement>;
  auditRef: Ref<HTMLButtonElement>;
}) {
  const latest = receipt.deliveries.at(-1);
  const { title, detail, tone } = receiptNote(receipt, canReplay);
  const status = enterpriseDeliveryStatus(receipt);
  const count = receipt.deliveries.reduce((sum, delivery) => sum + delivery.attempts.length, 0);
  return (
    <div className="enterprise-receipt-layout">
      <section
        className="enterprise-panel enterprise-receipt"
        aria-labelledby="enterprise-receipt-title"
      >
        <div className="enterprise-row">
          <p className="muted">工单审批回执</p>
          <EnterpriseBadge tone={status.tone}>{status.label}</EnterpriseBadge>
        </div>
        <h2 id="enterprise-receipt-title" ref={headingRef} tabIndex={-1}>
          {receipt.title}
        </h2>
        <dl className="enterprise-orders">
          <Order
            label={enterpriseReceiptSource(receipt)}
            number={receipt.ticketId}
            status={receipt.localStatus}
          />
          <Order
            label="企业工单"
            number={receipt.externalId}
            status={receipt.decision === 'APPROVED' ? 'approved' : 'rejected'}
          />
        </dl>
        <p className="enterprise-customer muted">客户 {receipt.customerId}</p>
        <div className="enterprise-receipt-outcome">
          <div className="enterprise-notice" data-tone={tone} role="status">
            <strong>{title}</strong>
            <p>{detail}</p>
          </div>
          {canReplay && latest?.status === 'dead_letter' && (
            <button
              ref={replayRef}
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => openReplay(latest)}
            >
              重放回执
            </button>
          )}
        </div>
      </section>
      <section className="enterprise-attempts" aria-labelledby="enterprise-attempts-title">
        <div className="enterprise-row">
          <h2 id="enterprise-attempts-title">投递明细</h2>
          {count > 0 && <small>{count} 次尝试</small>}
        </div>
        {receipt.deliveries.length > 1 && <p>保留各轮投递的完整记录。</p>}
        {count > 0 && (
          <ol>
            {receipt.deliveries.flatMap((delivery) =>
              delivery.attempts.map((attempt) => (
                <li key={`${delivery.deliveryId}:${attempt.attempt}`}>
                  <div>
                    <strong>
                      {delivery.round === 1
                        ? `第 ${attempt.attempt} 次`
                        : `第 ${delivery.round} 轮 · 重放第 ${attempt.attempt} 次`}
                    </strong>
                    <time dateTime={attempt.occurredAt}>{formatTime(attempt.occurredAt)}</time>
                  </div>
                  <small data-tone={successful(attempt.httpStatus) ? 'success' : 'failure'}>
                    {successful(attempt.httpStatus) ? '接收成功' : '接收失败'}
                  </small>
                </li>
              )),
            )}
          </ol>
        )}
        <button ref={auditRef} type="button" onClick={openAudit}>
          审计与追踪
        </button>
      </section>
    </div>
  );
}

function EnterpriseDialog({
  id,
  className = '',
  close,
  children,
}: {
  id: string;
  className?: string;
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    (
      node?.querySelector<HTMLElement>('[data-initial-focus]') ?? node?.querySelector('button')
    )?.focus({ preventScroll: true });
    return () => {
      if (node?.open) node.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`enterprise-dialog ${className}`}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      {children}
    </dialog>
  );
}

export function EnterpriseReplay({
  receipt,
  delivery,
  busy,
  permitted,
  failure,
  submit,
  close,
  changeToken,
}: {
  receipt: Stage12EnterpriseReceipt;
  delivery: Stage12EnterpriseDelivery;
  busy: boolean;
  permitted: boolean;
  failure?: EnterpriseFailure;
  submit: () => void;
  close: () => void;
  changeToken: () => void;
}) {
  const count = delivery.attempts.filter((attempt) => !successful(attempt.httpStatus)).length;
  return (
    <EnterpriseDialog
      id="enterprise-replay-title"
      className="enterprise-replay-dialog"
      close={close}
    >
      <h2 id="enterprise-replay-title">重放这条回执？</h2>
      <p className="muted">
        {receipt.externalId} 的企业审批已完成。重放会再次投递原事件，已有的 {count}{' '}
        条失败记录会保留。
      </p>
      {failure && (
        <EnterpriseError
          failure={failure}
          title="重放请求未完成"
          retryLabel={failure.retryable ? '重试重放' : undefined}
          retry={submit}
          changeToken={changeToken}
          disabled={busy || !permitted}
        />
      )}
      <div className="actions">
        <button type="button" disabled={busy} onClick={close}>
          取消
        </button>
        {!failure && (
          <button type="button" className="primary" disabled={busy || !permitted} onClick={submit}>
            {busy ? '正在发起重放…' : '确认重放'}
          </button>
        )}
      </div>
    </EnterpriseDialog>
  );
}

export function EnterpriseAudit({
  receipt,
  close,
}: {
  receipt: Stage12EnterpriseReceipt;
  close: () => void;
}) {
  const entries = [
    { time: receipt.createdAt, message: '企业审批系统 · 企业审批已返回', key: receipt.eventId },
    ...receipt.deliveries
      .filter(({ round }) => round > 1)
      .map((delivery) => ({
        time: delivery.createdAt,
        message: `工作台操作 · 已重放原事件 · 请求 ID ${delivery.requestId}`,
        key: delivery.deliveryId,
      })),
    ...receipt.deliveries.flatMap((delivery) =>
      delivery.attempts
        .filter(({ httpStatus }) => !successful(httpStatus))
        .map((attempt) => ({
          time: attempt.occurredAt,
          message: `企业投递器 · 第 ${delivery.round} 轮第 ${attempt.attempt} 次接收失败（${attempt.httpStatus ? `HTTP ${attempt.httpStatus}` : '网络错误'}）`,
          key: `${delivery.deliveryId}:${attempt.attempt}`,
        })),
    ),
    ...receipt.audit.map((entry, index) => ({
      time: entry.occurredAt,
      message: `工作台接收端 · ${entry.message} · 请求 ID ${entry.requestId}`,
      key: `audit:${index}`,
    })),
  ].sort((first, second) => new Date(first.time).getTime() - new Date(second.time).getTime());

  return (
    <EnterpriseDialog id="enterprise-audit-title" className="enterprise-audit-dialog" close={close}>
      <h2 id="enterprise-audit-title" tabIndex={-1} data-initial-focus>
        审计与追踪
      </h2>
      <div
        className="enterprise-audit-body"
        tabIndex={0}
        role="region"
        aria-label="回执标识与审计记录"
      >
        <p className="muted">回执 {receipt.externalId}</p>
        <dl className="enterprise-audit">
          <div>
            <dt>工单来源</dt>
            <dd>{enterpriseReceiptSource(receipt)}</dd>
          </div>
          <div>
            <dt>事件 ID</dt>
            <dd>
              <code>{receipt.eventId}</code>
            </dd>
          </div>
          {receipt.runId && (
            <div>
              <dt>运行 ID</dt>
              <dd>
                <code>{receipt.runId}</code>
              </dd>
            </div>
          )}
          {receipt.deliveries.map((delivery) => (
            <div key={delivery.deliveryId}>
              <dt>
                {receipt.deliveries.length > 1 ? `第 ${delivery.round} 轮投递 ID` : '投递 ID'}
              </dt>
              <dd>
                <code>{delivery.deliveryId}</code>
              </dd>
              <dt>请求 ID</dt>
              <dd>
                <code>{delivery.requestId}</code>
              </dd>
            </div>
          ))}
          <div>
            <dt>追踪 ID</dt>
            <dd>
              <code>{receipt.traceId}</code>
            </dd>
          </div>
        </dl>
        <ol className="enterprise-audit-events">
          {entries.map((entry) => (
            <li key={entry.key}>
              <time dateTime={entry.time}>{formatTime(entry.time)}</time> {entry.message}
            </li>
          ))}
        </ol>
      </div>
      <button type="button" onClick={close}>
        关闭
      </button>
    </EnterpriseDialog>
  );
}
