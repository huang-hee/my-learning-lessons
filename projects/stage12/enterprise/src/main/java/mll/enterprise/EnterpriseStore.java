package mll.enterprise;

import com.fasterxml.jackson.databind.ObjectMapper;
import mll.enterprise.EnterpriseModels.Attempt;
import mll.enterprise.EnterpriseModels.Connector;
import mll.enterprise.EnterpriseModels.Created;
import mll.enterprise.EnterpriseModels.Delivery;
import mll.enterprise.EnterpriseModels.Overview;
import mll.enterprise.EnterpriseModels.Owner;
import mll.enterprise.EnterpriseModels.Receipt;
import mll.enterprise.EnterpriseModels.Reservation;
import mll.enterprise.EnterpriseModels.Submission;
import mll.enterprise.ExternalEnterpriseClient.Approval;
import mll.enterprise.WebhookDispatcher.AttemptResult;
import mll.enterprise.WebhookDispatcher.Envelope;
import mll.enterprise.WebhookDispatcher.OutboxStore;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

final class EnterpriseStore implements AutoCloseable, OutboxStore {
    private static final long FIRST_SEND_DELAY_MS = 500;
    private final ObjectMapper mapper;
    private final Connection db;

    EnterpriseStore(Path path, ObjectMapper mapper) throws SQLException {
        this.mapper = mapper;
        db = DriverManager.getConnection("jdbc:sqlite:" + path.toAbsolutePath());
        try {
            initialize();
        } catch (SQLException | RuntimeException error) {
            try {
                db.close();
            } catch (SQLException closeError) {
                error.addSuppressed(closeError);
            }
            throw error;
        }
    }

    private void initialize() throws SQLException {
        try (var statement = db.createStatement()) {
            statement.execute("PRAGMA foreign_keys = ON");
            statement.execute("PRAGMA busy_timeout = 5000");
        }
        transaction(() -> {
            update("""
                    CREATE TABLE IF NOT EXISTS connectors (
                      tenant_id TEXT NOT NULL, subject_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
                      connected_at INTEGER NOT NULL,
                      PRIMARY KEY (tenant_id, subject_id, workspace_id)
                    )
                    """);
            update("""
                    CREATE TABLE IF NOT EXISTS receipts (
                      event_id TEXT PRIMARY KEY,
                      tenant_id TEXT NOT NULL, subject_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
                      run_id TEXT, ticket_id TEXT NOT NULL, title TEXT NOT NULL,
                      external_id TEXT, customer_id TEXT,
                      decision TEXT NOT NULL, scenario TEXT NOT NULL,
                      trace_id TEXT NOT NULL, request_id TEXT NOT NULL, created_at INTEGER NOT NULL,
                      UNIQUE (tenant_id, subject_id, workspace_id, run_id),
                      FOREIGN KEY (tenant_id, subject_id, workspace_id)
                        REFERENCES connectors(tenant_id, subject_id, workspace_id)
                    )
                    """);
            update("""
                    CREATE TABLE IF NOT EXISTS deliveries (
                      delivery_id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES receipts(event_id),
                      round INTEGER NOT NULL, request_id TEXT NOT NULL, status TEXT NOT NULL,
                      created_at INTEGER NOT NULL, due_at INTEGER, attempt_count INTEGER NOT NULL DEFAULT 0,
                      UNIQUE (event_id, round),
                      CHECK ((status IN ('pending', 'retry_wait') AND due_at IS NOT NULL)
                          OR (status IN ('delivered', 'dead_letter') AND due_at IS NULL))
                    )
                    """);
            update("""
                    CREATE INDEX IF NOT EXISTS deliveries_due ON deliveries(due_at) WHERE due_at IS NOT NULL
                    """);
            update("""
                    CREATE TABLE IF NOT EXISTS attempts (
                      delivery_id TEXT NOT NULL REFERENCES deliveries(delivery_id),
                      attempt INTEGER NOT NULL, occurred_at INTEGER NOT NULL,
                      http_status INTEGER NOT NULL, message TEXT NOT NULL,
                      PRIMARY KEY (delivery_id, attempt)
                    )
                    """);
            update("""
                    CREATE TABLE IF NOT EXISTS commands (
                      tenant_id TEXT NOT NULL, subject_id TEXT NOT NULL, command_key TEXT NOT NULL,
                      fingerprint TEXT NOT NULL, event_id TEXT REFERENCES receipts(event_id),
                      PRIMARY KEY (tenant_id, subject_id, command_key)
                    )
                    """);
            return null;
        });
    }

    synchronized Overview overview(Owner owner) throws SQLException {
        var receipts = new ArrayList<Receipt>();
        try (var stmt = prepare("""
                SELECT * FROM receipts
                WHERE tenant_id = ? AND subject_id = ? AND workspace_id = ? AND external_id IS NOT NULL
                ORDER BY created_at DESC, rowid DESC
                """, owner.tenantId(), owner.subjectId(), owner.workspaceId());
             var rows = stmt.executeQuery()) {
            while (rows.next()) {
                receipts.add(receipt(rows));
            }
        }
        return new Overview(connector(owner), receipts);
    }

    synchronized boolean needsConnection(Owner owner, String key) throws SQLException {
        command(owner, key, fingerprint("connect", owner.workspaceId()));
        return connector(owner) == null;
    }

    synchronized Connector connect(Owner owner, String key, Instant now) throws SQLException {
        return transaction(() -> {
            String fingerprint = fingerprint("connect", owner.workspaceId());
            if (command(owner, key, fingerprint) == null) {
                update("""
                        INSERT INTO connectors (tenant_id, subject_id, workspace_id, connected_at)
                        VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING
                        """, owner.tenantId(), owner.subjectId(), owner.workspaceId(), now.toEpochMilli());
                saveCommand(owner, key, fingerprint, null);
            }
            return connector(owner);
        });
    }

    synchronized Reservation reserve(Owner owner, String key, Submission submission, String requestId,
                                     String traceId, Instant now) throws SQLException {
        return transaction(() -> {
            String fingerprint = fingerprint("create", owner.workspaceId(), submission.runId(),
                    submission.ticketId(), submission.title(), submission.decision(), submission.scenario());
            Command previous = command(owner, key, fingerprint);
            if (previous != null) {
                return new Reservation(previous.eventId(), findReceipt(owner, previous.eventId()) != null);
            }
            if (connector(owner) == null) {
                throw new EnterpriseProblem(409, "请先连接华东审批中心");
            }
            if (submission.runId() != null && hasRun(owner, submission.runId())) {
                throw new EnterpriseProblem(409, "这张工单已关联企业回执");
            }
            // 先持久化归属与原请求，企业响应丢失时可使用同一个操作号继续。
            String eventId = UUID.randomUUID().toString();
            update("""
                    INSERT INTO receipts (event_id, tenant_id, subject_id, workspace_id, run_id,
                      ticket_id, title, decision, scenario, trace_id, request_id, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, eventId, owner.tenantId(), owner.subjectId(), owner.workspaceId(),
                    submission.runId(), submission.ticketId(), submission.title(),
                    submission.decision(), submission.scenario(), traceId, requestId, now.toEpochMilli());
            saveCommand(owner, key, fingerprint, eventId);
            return new Reservation(eventId, false);
        });
    }

    synchronized Created finish(Owner owner, String eventId, Approval approval, Instant now)
            throws SQLException {
        return transaction(() -> {
            int changed = update("""
                    UPDATE receipts SET external_id = ?, customer_id = ?, decision = ?
                    WHERE event_id = ? AND tenant_id = ? AND subject_id = ? AND workspace_id = ?
                      AND external_id IS NULL
                    """, approval.externalId(), approval.customerId(), approval.decision(), eventId,
                    owner.tenantId(), owner.subjectId(), owner.workspaceId());
            if (changed == 1) {
                try (var stmt = prepare("SELECT request_id FROM receipts WHERE event_id = ?", eventId);
                     var row = stmt.executeQuery()) {
                    if (!row.next()) throw new SQLException("找不到回执的原始请求号");
                    addDelivery(eventId, 1, row.getString("request_id"), now);
                }
            }
            return new Created(requireReceipt(owner, eventId), changed == 1);
        });
    }

    synchronized Receipt requireReceipt(Owner owner, String eventId) throws SQLException {
        Receipt receipt = findReceipt(owner, eventId);
        if (receipt == null) throw new EnterpriseProblem(404, "找不到企业回执");
        return receipt;
    }

    synchronized Receipt replay(Owner owner, String key, String eventId, String deliveryId,
                                String requestId, Instant now) throws SQLException {
        return transaction(() -> {
            String fingerprint = fingerprint("replay", owner.workspaceId(), eventId, deliveryId);
            if (command(owner, key, fingerprint) != null) return requireReceipt(owner, eventId);
            Receipt receipt = requireReceipt(owner, eventId);
            Delivery latest = receipt.deliveries().getLast();
            if (!latest.deliveryId().equals(deliveryId) || !latest.status().equals("dead_letter")) {
                throw new EnterpriseProblem(409, "只能重放当前的死信投递");
            }
            addDelivery(eventId, latest.round() + 1, requestId, now);
            saveCommand(owner, key, fingerprint, eventId);
            return requireReceipt(owner, eventId);
        });
    }

    @Override
    public synchronized Optional<Envelope> nextDue(Instant now) throws SQLException {
        try (var stmt = prepare("""
                SELECT r.*, d.delivery_id, d.round, d.attempt_count
                FROM deliveries d JOIN receipts r ON r.event_id = d.event_id
                WHERE d.due_at <= ?
                ORDER BY d.due_at, d.rowid LIMIT 1
                """, now.toEpochMilli());
             var row = stmt.executeQuery()) {
            if (!row.next()) return Optional.empty();
            return Optional.of(new Envelope(row.getString("event_id"), row.getString("tenant_id"),
                    row.getString("subject_id"), row.getString("workspace_id"), row.getString("run_id"),
                    row.getString("ticket_id"), row.getString("external_id"), row.getString("customer_id"),
                    row.getString("decision"), row.getString("scenario"), row.getString("trace_id"),
                    row.getString("delivery_id"), row.getInt("round"), row.getInt("attempt_count") + 1));
        }
    }

    @Override
    public synchronized void record(Envelope envelope, AttemptResult result) throws SQLException {
        transaction(() -> {
            Long dueAt = result.dueAt() == null ? null : result.dueAt().toEpochMilli();
            int changed = update("""
                    UPDATE deliveries SET status = ?, due_at = ?, attempt_count = ?
                    WHERE delivery_id = ? AND event_id = ? AND attempt_count = ? AND due_at IS NOT NULL
                    """, result.status(), dueAt, envelope.attempt(), envelope.deliveryId(), envelope.eventId(),
                    envelope.attempt() - 1);
            if (changed == 1) {
                update("""
                        INSERT INTO attempts (delivery_id, attempt, occurred_at, http_status, message)
                        VALUES (?, ?, ?, ?, ?)
                        """, envelope.deliveryId(), envelope.attempt(), result.occurredAt().toEpochMilli(),
                        result.httpStatus(), result.message());
            }
            return null;
        });
    }

    private Connector connector(Owner owner) throws SQLException {
        try (var stmt = prepare("""
                SELECT connected_at FROM connectors
                WHERE tenant_id = ? AND subject_id = ? AND workspace_id = ?
                """, owner.tenantId(), owner.subjectId(), owner.workspaceId());
             var row = stmt.executeQuery()) {
            return row.next() ? new Connector(EnterpriseModels.CONNECTOR_NAME, timestamp(row, "connected_at")) : null;
        }
    }

    private boolean hasRun(Owner owner, String runId) throws SQLException {
        try (var stmt = prepare("""
                SELECT 1 FROM receipts WHERE tenant_id = ? AND subject_id = ? AND workspace_id = ? AND run_id = ?
                """, owner.tenantId(), owner.subjectId(), owner.workspaceId(), runId);
             var row = stmt.executeQuery()) {
            return row.next();
        }
    }

    private Receipt findReceipt(Owner owner, String eventId) throws SQLException {
        try (var stmt = prepare("""
                SELECT * FROM receipts WHERE event_id = ? AND tenant_id = ? AND subject_id = ?
                  AND workspace_id = ? AND external_id IS NOT NULL
                """, eventId, owner.tenantId(), owner.subjectId(), owner.workspaceId());
             var row = stmt.executeQuery()) {
            return row.next() ? receipt(row) : null;
        }
    }

    private Receipt receipt(ResultSet row) throws SQLException {
        String eventId = row.getString("event_id");
        return new Receipt(eventId, row.getString("workspace_id"), row.getString("run_id"),
                row.getString("ticket_id"), row.getString("title"), row.getString("external_id"),
                row.getString("customer_id"), row.getString("decision"), row.getString("scenario"),
                row.getString("trace_id"), timestamp(row, "created_at"), deliveries(eventId));
    }

    private List<Delivery> deliveries(String eventId) throws SQLException {
        var deliveries = new ArrayList<Delivery>();
        try (var stmt = prepare("SELECT * FROM deliveries WHERE event_id = ? ORDER BY round", eventId);
             var rows = stmt.executeQuery()) {
            while (rows.next()) {
                String deliveryId = rows.getString("delivery_id");
                deliveries.add(new Delivery(deliveryId, rows.getInt("round"), rows.getString("request_id"),
                        rows.getString("status"), timestamp(rows, "created_at"), attempts(deliveryId)));
            }
        }
        return deliveries;
    }

    private List<Attempt> attempts(String deliveryId) throws SQLException {
        var attempts = new ArrayList<Attempt>();
        try (var stmt = prepare("SELECT * FROM attempts WHERE delivery_id = ? ORDER BY attempt", deliveryId);
             var rows = stmt.executeQuery()) {
            while (rows.next()) {
                attempts.add(new Attempt(rows.getInt("attempt"), timestamp(rows, "occurred_at"),
                        rows.getInt("http_status"), rows.getString("message")));
            }
        }
        return attempts;
    }

    private void addDelivery(String eventId, int round, String requestId, Instant now) throws SQLException {
        long createdAt = now.toEpochMilli();
        update("""
                INSERT INTO deliveries (delivery_id, event_id, round, request_id, status, created_at, due_at)
                VALUES (?, ?, ?, ?, 'pending', ?, ?)
                """, UUID.randomUUID().toString(), eventId, round, requestId,
                createdAt, createdAt + FIRST_SEND_DELAY_MS);
    }

    private record Command(String eventId) {}

    private Command command(Owner owner, String key, String fingerprint) throws SQLException {
        try (var stmt = prepare("""
                SELECT fingerprint, event_id FROM commands WHERE tenant_id = ? AND subject_id = ? AND command_key = ?
                """, owner.tenantId(), owner.subjectId(), key);
             var row = stmt.executeQuery()) {
            if (!row.next()) return null;
            if (!row.getString("fingerprint").equals(fingerprint)) {
                throw new EnterpriseProblem(409, "幂等键已用于另一条请求");
            }
            return new Command(row.getString("event_id"));
        }
    }

    private void saveCommand(Owner owner, String key, String fingerprint, String eventId) throws SQLException {
        update("""
                INSERT INTO commands (tenant_id, subject_id, command_key, fingerprint, event_id) VALUES (?, ?, ?, ?, ?)
                """, owner.tenantId(), owner.subjectId(), key, fingerprint, eventId);
    }

    private String fingerprint(String... parts) {
        var fields = mapper.createArrayNode();
        for (String part : parts) fields.add(part);
        return fields.toString();
    }

    private String timestamp(ResultSet row, String column) throws SQLException {
        return Instant.ofEpochMilli(row.getLong(column)).toString();
    }

    private PreparedStatement prepare(String sql, Object... params) throws SQLException {
        PreparedStatement stmt = db.prepareStatement(sql);
        try {
            for (int index = 0; index < params.length; index++) {
                stmt.setObject(index + 1, params[index]);
            }
            return stmt;
        } catch (SQLException error) {
            try {
                stmt.close();
            } catch (SQLException closeError) {
                error.addSuppressed(closeError);
            }
            throw error;
        }
    }

    private int update(String sql, Object... params) throws SQLException {
        try (var stmt = prepare(sql, params)) {
            return stmt.executeUpdate();
        }
    }

    @FunctionalInterface
    private interface Transaction<T> {
        T execute() throws SQLException;
    }

    private <T> T transaction(Transaction<T> transaction) throws SQLException {
        db.setAutoCommit(false);
        try {
            T result = transaction.execute();
            db.commit();
            return result;
        } catch (SQLException | RuntimeException error) {
            try {
                db.rollback();
            } catch (SQLException rollbackError) {
                error.addSuppressed(rollbackError);
            }
            throw error;
        } finally {
            db.setAutoCommit(true);
        }
    }

    @Override
    public synchronized void close() throws SQLException {
        db.close();
    }
}
