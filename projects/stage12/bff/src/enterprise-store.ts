import type {
  Stage12EnterpriseAudit,
  Stage12EnterpriseLocalStatus,
  Stage12EnterpriseReceipt,
  Stage12EnterpriseWebhookRequest,
} from '@mll/contracts';
import type { DatabaseSync } from 'node:sqlite';
import { BffError } from './errors.ts';
import { enterpriseEventIdentity, type EnterpriseReceipt } from './enterprise-protocol.ts';

const schema = `
  CREATE TABLE IF NOT EXISTS enterprise_events (
    event_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    identity TEXT NOT NULL,
    local_status TEXT NOT NULL CHECK (local_status IN ('pending', 'approved', 'rejected'))
  );
  CREATE TABLE IF NOT EXISTS enterprise_audit (
    id INTEGER PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES enterprise_events(event_id),
    delivery_id TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    request_id TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    message TEXT NOT NULL,
    UNIQUE (event_id, delivery_id, attempt)
  );
`;

export const enterpriseReceiptFailure = '工作台暂时无法接收回执';

interface EnterpriseProjection {
  identity: string;
  local_status: Stage12EnterpriseLocalStatus;
}

export class EnterpriseStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec(schema);
  }

  project(receipt: EnterpriseReceipt): Stage12EnterpriseReceipt {
    const history = this.#db
      .prepare(
        `SELECT e.identity, e.local_status, a.request_id AS requestId, a.occurred_at AS occurredAt, a.message
         FROM enterprise_events e JOIN enterprise_audit a ON e.event_id = a.event_id
         WHERE e.event_id = ? AND e.workspace_id = ? ORDER BY a.id`,
      )
      .all(receipt.eventId, receipt.workspaceId) as unknown as (EnterpriseProjection &
      Stage12EnterpriseAudit)[];
    const [event] = history;
    if (!event) return { ...receipt, localStatus: 'pending', audit: [] };
    if (event.identity !== enterpriseEventIdentity(receipt)) {
      throw new BffError(502, 'upstream_unavailable', '企业回执与工作台审批记录不一致', true);
    }
    const audit = history.map(({ requestId, occurredAt, message }) => ({
      requestId,
      occurredAt,
      message,
    }));
    return { ...receipt, localStatus: event.local_status, audit };
  }

  consume(
    payload: Stage12EnterpriseWebhookRequest,
    requestId: string,
    validateSource: () => void,
  ): 'applied' | 'duplicate' | 'unavailable' {
    const { eventId, workspaceId, decision, scenario, deliveryId, round, attempt } = payload;
    const identity = enterpriseEventIdentity(payload);
    const fails =
      round === 1 && (scenario === 'always_fail' || (scenario === 'fail_once' && attempt === 1));

    // 串行检查事件及尝试记录，审批状态和成功审计对外同时可见。
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.#db
        .prepare('SELECT identity, local_status FROM enterprise_events WHERE event_id = ?')
        .get(eventId) as EnterpriseProjection | undefined;
      if (existing && existing.identity !== identity) {
        throw new BffError(409, 'invalid_request', '事件编号已关联另一份企业回执');
      }
      if (existing?.local_status === 'approved' || existing?.local_status === 'rejected') {
        this.#db.exec('COMMIT');
        return 'duplicate';
      }
      if (!existing) {
        validateSource();
        this.#db
          .prepare(
            `INSERT INTO enterprise_events (event_id, workspace_id, identity, local_status)
                    VALUES (?, ?, ?, 'pending')`,
          )
          .run(eventId, workspaceId, identity);
      }

      const localStatus = decision === 'APPROVED' ? 'approved' : 'rejected';
      const message = fails
        ? enterpriseReceiptFailure
        : decision === 'APPROVED'
          ? '已同步企业批准结果'
          : '已同步企业驳回结果';
      const write = this.#db
        .prepare(
          `INSERT INTO enterprise_audit (event_id, delivery_id, attempt, request_id, occurred_at, message)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (event_id, delivery_id, attempt) DO NOTHING`,
        )
        .run(eventId, deliveryId, attempt, requestId, new Date().toISOString(), message);
      if (!fails && write.changes === 0) {
        throw new BffError(409, 'invalid_request', '回执尝试编号已关联失败记录');
      }
      if (!fails) {
        this.#db
          .prepare('UPDATE enterprise_events SET local_status = ? WHERE event_id = ?')
          .run(localStatus, eventId);
      }
      this.#db.exec('COMMIT');
      return fails ? 'unavailable' : 'applied';
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    }
  }
}
