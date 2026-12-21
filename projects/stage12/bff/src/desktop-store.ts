import type {
  Stage12DesktopAudit,
  Stage12DesktopNote,
  Stage12DesktopSaveRequest,
  Stage12RequestContext,
} from '@mll/contracts';
import type { DatabaseSync } from 'node:sqlite';
import { BffError, notFound } from './errors.ts';

const schema = `
  CREATE TABLE IF NOT EXISTS desktop_note_revisions (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    event_id TEXT NOT NULL REFERENCES enterprise_events(event_id),
    version INTEGER NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991),
    text TEXT NOT NULL,
    device_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    PRIMARY KEY (workspace_id, event_id, version),
    UNIQUE (workspace_id, idempotency_key)
  );
`;

interface Revision extends Stage12DesktopAudit {
  text: string;
}

export class DesktopStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec(schema);
  }

  read(context: Stage12RequestContext, workspaceId: string, eventId: string): Stage12DesktopNote {
    this.#requireConsumedReceipt(context, workspaceId, eventId);
    return this.#note(workspaceId, eventId, context.scopes.includes('runs:write'));
  }

  save(
    context: Stage12RequestContext,
    request: Stage12DesktopSaveRequest,
    key: string,
  ): Stage12DesktopNote {
    const { workspaceId, eventId, deviceId, baseVersion, text } = request;
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      this.#requireConsumedReceipt(context, workspaceId, eventId);
      const previous = this.#db
        .prepare(
          `SELECT event_id AS eventId, version, device_id AS deviceId, text
           FROM desktop_note_revisions WHERE workspace_id = ? AND idempotency_key = ?`,
        )
        .get(workspaceId, key) as
        (Pick<Revision, 'version' | 'deviceId' | 'text'> & { eventId: string }) | undefined;

      let version;
      if (previous) {
        if (
          eventId !== previous.eventId ||
          deviceId !== previous.deviceId ||
          baseVersion !== previous.version - 1 ||
          text !== previous.text
        ) {
          throw new BffError(409, 'idempotency_conflict', '幂等键已用于另一份备注提交');
        }
        version = previous.version;
      } else {
        const saved = this.#db
          .prepare(
            `WITH latest AS (
               SELECT COALESCE(MAX(version), 0) AS version
               FROM desktop_note_revisions WHERE workspace_id = ? AND event_id = ?
             )
             INSERT INTO desktop_note_revisions (
               workspace_id, event_id, version, text, device_id, request_id, occurred_at,
               idempotency_key
             )
             SELECT ?, ?, latest.version + 1, ?, ?, ?, ?, ? FROM latest
             WHERE latest.version = ? AND latest.version < 9007199254740991
             RETURNING version`,
          )
          .get(
            workspaceId,
            eventId,
            workspaceId,
            eventId,
            text,
            deviceId,
            context.requestId,
            new Date().toISOString(),
            key,
            baseVersion,
          );
        if (!saved) throw new BffError(409, 'invalid_request', '备注版本已变更，请重新读取');
        version = saved.version as number;
      }

      // 按保存版本截断历史，后续写入不会改变幂等重放的响应。
      const note = this.#note(workspaceId, eventId, true, version);
      this.#db.exec('COMMIT');
      return note;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #requireConsumedReceipt(
    { tenantId, subjectId }: Stage12RequestContext,
    workspaceId: string,
    eventId: string,
  ): void {
    const receipt = this.#db
      .prepare(
        `SELECT 1 FROM enterprise_events e JOIN workspaces w ON w.id = e.workspace_id
         WHERE w.id = ? AND w.tenant_id = ? AND w.subject_id = ? AND e.event_id = ?
           AND e.local_status IN ('approved', 'rejected')`,
      )
      .get(workspaceId, tenantId, subjectId, eventId);
    if (!receipt) throw notFound();
  }

  #note(
    workspaceId: string,
    eventId: string,
    canWrite: boolean,
    version = Number.MAX_SAFE_INTEGER,
  ): Stage12DesktopNote {
    const revisions = this.#db
      .prepare(
        `SELECT version, text, device_id AS deviceId, request_id AS requestId,
                occurred_at AS occurredAt
         FROM desktop_note_revisions WHERE workspace_id = ? AND event_id = ? AND version <= ?
         ORDER BY version DESC LIMIT 20`,
      )
      .all(workspaceId, eventId, version) as unknown as Revision[];
    const latest = revisions[0];
    return {
      workspaceId,
      eventId,
      version: latest?.version ?? 0,
      text: latest?.text ?? '',
      canWrite,
      audit: revisions.reverse().map(({ version, deviceId, requestId, occurredAt }) => ({
        version,
        deviceId,
        requestId,
        occurredAt,
      })),
    };
  }
}
