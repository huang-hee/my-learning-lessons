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
        // TODO 第 1 步：两条 INSERT 放进同一个事务
        throw new UnsupportedOperationException("第 1 步：还没有写 approve");
    }

    /** 投递一条到期的事件，返回有没有领到。发请求时不占着数据库。 */
    public boolean deliverNext(long now, Sender sender) throws SQLException, InterruptedException {
        // TODO 第 1 步：领一条，发出去，记下结果
        throw new UnsupportedOperationException("第 1 步：还没有写 deliverNext");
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
