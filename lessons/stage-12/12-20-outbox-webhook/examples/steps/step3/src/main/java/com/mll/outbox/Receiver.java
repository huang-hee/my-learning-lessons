package com.mll.outbox;

import java.io.IOException;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.Arrays;

/** 工作台这一侧：收 Webhook，把审批结果写进本地。 */
public final class Receiver {
    private final Sqlite store;
    private final Webhook webhook;

    // #region 两张表
    public Receiver(Path file, Webhook webhook) throws SQLException {
        this.webhook = webhook;
        store = new Sqlite(file);
        store.initialize("""
                CREATE TABLE IF NOT EXISTS inbox (
                    event_id TEXT PRIMARY KEY,
                    body     BLOB NOT NULL
                )
                """, """
                CREATE TABLE IF NOT EXISTS local_results (
                    ticket_id   TEXT NOT NULL,
                    external_id TEXT NOT NULL,
                    decision    TEXT NOT NULL
                )
                """);
    }
    // #endregion 两张表

    // #region 接收入口
    /** 返回要回给对方的状态码。body 是请求体的原始字节。 */
    public int receive(String keyId, String timestamp, String signature, byte[] body, long now)
            throws SQLException {
        if (!webhook.verify(keyId, timestamp, signature, body, now)) return 401;
        Event event;
        try {
            event = Event.fromBody(body);
        } catch (IOException malformed) {
            return 400;
        }
        return event == null ? 400 : applyOnce(event, body);
    }
    // #endregion 接收入口

    // #region 只写一次
    private int applyOnce(Event event, byte[] body) throws SQLException {
        try (var db = store.open()) {
            db.setAutoCommit(false);
            try {
                int inserted = Sqlite.write(db,
                        "INSERT INTO inbox (event_id, body) VALUES (?, ?) ON CONFLICT(event_id) DO NOTHING",
                        event.eventId(), body);
                int status;
                if (inserted == 1) {
                    Sqlite.write(db, "INSERT INTO local_results (ticket_id, external_id, decision) VALUES (?, ?, ?)",
                            event.ticketId(), event.externalId(), event.decision());
                    status = 202;
                } else {
                    status = sameBody(db, event.eventId(), body) ? 200 : 409;
                }
                db.commit();
                return status;
            } catch (SQLException error) {
                Sqlite.rollback(db, error);
                throw error;
            }
        }
    }

    private static boolean sameBody(Connection db, String eventId, byte[] body) throws SQLException {
        try (var query = db.prepareStatement("SELECT body FROM inbox WHERE event_id = ?")) {
            query.setString(1, eventId);
            try (var row = query.executeQuery()) {
                return row.next() && Arrays.equals(row.getBytes("body"), body);
            }
        }
    }
    // #endregion 只写一次

    public int appliedCount(String ticketId) throws SQLException {
        try (var db = store.open();
                var query = db.prepareStatement("SELECT count(*) FROM local_results WHERE ticket_id = ?")) {
            query.setString(1, ticketId);
            try (var row = query.executeQuery()) {
                return row.next() ? row.getInt(1) : 0;
            }
        }
    }
}
