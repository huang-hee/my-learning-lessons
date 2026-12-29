package com.mll.outbox;

import java.io.IOException;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.Optional;

/** 企业系统这一侧：保存审批，再把事件投递出去。 */
public final class Enterprise {
    /** 领走一条之后，这么多秒内别的投递器不会再领。要比一次请求的超时长。 */
    static final long LEASE_SECONDS = 30;

    private final Sqlite store;
    private final RetryPolicy policy;

    public Enterprise(Path file, RetryPolicy policy) throws SQLException {
        this.policy = policy;
        store = new Sqlite(file);
        store.initialize("""
                CREATE TABLE IF NOT EXISTS approvals (
                    external_id TEXT PRIMARY KEY,
                    ticket_id   TEXT NOT NULL,
                    decision    TEXT NOT NULL
                )
                """, """
                CREATE TABLE IF NOT EXISTS outbox (
                    event_id   TEXT PRIMARY KEY,
                    body       BLOB NOT NULL,
                    status     TEXT NOT NULL DEFAULT 'pending',
                    attempts   INTEGER NOT NULL DEFAULT 0,
                    next_at    INTEGER,
                    last_error TEXT
                )
                """);
    }

    /** 接收方的回答。retryAfter 是 Retry-After 响应头里的秒数，没有就是 null。 */
    public record Reply(int status, Long retryAfter) {}

    /** 把正文发出去。没有得到回答时抛出 IOException。 */
    @FunctionalInterface
    public interface Sender {
        Reply post(byte[] body, long now) throws IOException, InterruptedException;
    }

    /** outbox 里的一行，给示例和测试查看。 */
    public record Delivery(String eventId, String status, int attempts, Long nextAt, String lastError) {}

    /** 领到手的一条。attempts 从 1 开始，是第几次投递。 */
    record Claimed(String eventId, byte[] body, int attempts) {}

    /** 审批结果和待投递事件要么都在，要么都不在。 */
    public void approve(Event event, long now) throws SQLException {
        byte[] body = event.toBody();
        try (var db = store.open()) {
            db.setAutoCommit(false);
            try {
                Sqlite.write(db, "INSERT INTO approvals (external_id, ticket_id, decision) VALUES (?, ?, ?)",
                        event.externalId(), event.ticketId(), event.decision());
                Sqlite.write(db, "INSERT INTO outbox (event_id, body, next_at) VALUES (?, ?, ?)",
                        event.eventId(), body, now);
                db.commit();
            } catch (SQLException error) {
                Sqlite.rollback(db, error);
                throw error;
            }
        }
    }

    private Optional<Claimed> claim(long now) throws SQLException {
        try (var db = store.open(); var sql = db.createStatement()) {
            // 先拿到写锁再查，别的投递器这时查不进来
            sql.execute("BEGIN IMMEDIATE");
            try {
                Claimed claimed = null;
                try (var row = sql.executeQuery("SELECT event_id, body, attempts FROM outbox WHERE status = 'pending'"
                        + " AND next_at <= " + now + " ORDER BY next_at, event_id LIMIT 1")) {
                    if (row.next()) claimed = new Claimed(row.getString(1), row.getBytes(2), row.getInt(3) + 1);
                }
                if (claimed != null) {
                    Sqlite.write(db, "UPDATE outbox SET attempts = ?, next_at = ? WHERE event_id = ?",
                            claimed.attempts(), now + LEASE_SECONDS, claimed.eventId());
                }
                sql.execute("COMMIT");
                return Optional.ofNullable(claimed);
            } catch (SQLException error) {
                sql.execute("ROLLBACK");
                throw error;
            }
        }
    }

    /** 投递一条到期的事件，返回有没有领到。发请求时不占着数据库。 */
    public boolean deliverNext(long now, Sender sender) throws SQLException, InterruptedException {
        var next = claim(now);
        if (next.isEmpty()) return false;
        Claimed claimed = next.get();
        Reply reply;
        try {
            reply = sender.post(claimed.body(), now);
        } catch (IOException unanswered) {
            reply = null;
        }
        record(claimed, policy.after(claimed.attempts(), reply, now));
        return true;
    }

    /** attempts 对不上，说明租约已经过期、别人又领走了，这份迟到的结果不算数。 */
    private void record(Claimed claimed, RetryPolicy.Next next) throws SQLException {
        try (var db = store.open()) {
            Sqlite.write(db, """
                    UPDATE outbox SET status = ?, next_at = ?, last_error = ?
                    WHERE event_id = ? AND status = 'pending' AND attempts = ?
                    """, next.status(), next.nextAt(), next.error(), claimed.eventId(), claimed.attempts());
        }
    }

    public Delivery delivery(String eventId) throws SQLException {
        try (var db = store.open(); var query = db.prepareStatement("SELECT * FROM outbox WHERE event_id = ?")) {
            query.setString(1, eventId);
            try (var row = query.executeQuery()) {
                if (!row.next()) return null;
                long nextAt = row.getLong("next_at");
                Long scheduledAt = row.wasNull() ? null : nextAt;
                return new Delivery(eventId, row.getString("status"), row.getInt("attempts"),
                        scheduledAt, row.getString("last_error"));
            }
        }
    }

    public String decision(String externalId) throws SQLException {
        try (var db = store.open();
                var query = db.prepareStatement("SELECT decision FROM approvals WHERE external_id = ?")) {
            query.setString(1, externalId);
            try (var row = query.executeQuery()) {
                return row.next() ? row.getString("decision") : null;
            }
        }
    }
}
