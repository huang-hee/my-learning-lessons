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

    /** 返回要回给对方的状态码。body 是请求体的原始字节。 */
    public int receive(String keyId, String timestamp, String signature, byte[] body, long now)
            throws SQLException {
        // TODO 第 3 步：先验签，再解析，再写入
        throw new UnsupportedOperationException("第 3 步：还没有写 receive");
    }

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
