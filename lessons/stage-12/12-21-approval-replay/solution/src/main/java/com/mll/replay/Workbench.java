package com.mll.replay;

import com.mll.replay.Model.ApplyAudit;
import com.mll.replay.Model.Message;
import com.mll.replay.Model.Owner;
import com.mll.replay.Model.Problem;
import com.mll.replay.Model.Ticket;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.List;

/** 工作台：收到审批结果，写进自己的数据库。 */
public final class Workbench {
    private final Sqlite store;

    // #region 三张表
    public Workbench(Path file) throws SQLException {
        store = new Sqlite(file);
        store.initialize("""
                CREATE TABLE IF NOT EXISTS inbox (
                    owner TEXT, event_id TEXT, content TEXT NOT NULL,
                    PRIMARY KEY (owner, event_id)
                )
                """, """
                CREATE TABLE IF NOT EXISTS tickets (
                    owner TEXT, ticket_id TEXT, status TEXT NOT NULL, changes INTEGER NOT NULL DEFAULT 1,
                    PRIMARY KEY (owner, ticket_id)
                )
                """, """
                CREATE TABLE IF NOT EXISTS apply_audit (
                    owner TEXT NOT NULL, event_id TEXT NOT NULL, decision TEXT NOT NULL,
                    request_id TEXT NOT NULL, trace_id TEXT NOT NULL, at INTEGER NOT NULL
                )
                """);
    }
    // #endregion 三张表

    // #region 应用结果
    /** 应用一次审批结果。返回 true 表示这次写进去了，false 表示以前已经写过。 */
    public boolean receive(Message message, long now) throws SQLException {
        String owner = message.owner().key();
        try (var db = store.open()) {
            db.setAutoCommit(false);
            try {
                boolean first = Sqlite.write(db, "INSERT INTO inbox (owner, event_id, content) VALUES (?, ?, ?)"
                        + " ON CONFLICT DO NOTHING", owner, message.eventId(), content(message)) == 1;
                if (first) {
                    Sqlite.write(db, """
                            INSERT INTO tickets (owner, ticket_id, status) VALUES (?, ?, ?)
                            ON CONFLICT DO UPDATE SET status = excluded.status, changes = changes + 1
                            """, owner, message.ticketId(), message.decision());
                    Sqlite.write(db, "INSERT INTO apply_audit (owner, event_id, decision, request_id, trace_id, at)"
                            + " VALUES (?, ?, ?, ?, ?, ?)", owner, message.eventId(), message.decision(),
                            message.requestId(), message.traceId(), now);
                } else if (!content(message).equals(saved(db, owner, message.eventId()))) {
                    throw new Problem(409, "事件 " + message.eventId() + " 已经收到过，内容不一样");
                }
                db.commit();
                return first;
            } catch (SQLException | Problem error) {
                Sqlite.rollback(db, error);
                throw error;
            }
        }
    }
    // #endregion 应用结果

    /** 用来判断是不是同一份内容。请求号每次都可能不同，不算进去。已经写好，下面几个方法也是。 */
    private static String content(Message message) {
        return String.join("\n", message.ticketId(), message.externalId(), message.decision());
    }

    private static String saved(Connection db, String owner, String eventId) throws SQLException {
        return Sqlite.list(db, "SELECT content FROM inbox WHERE owner = ? AND event_id = ?",
                row -> row.getString("content"), owner, eventId).stream().findFirst().orElse(null);
    }

    /** 还没有收到结果的工单是 pending。 */
    public Ticket ticket(Owner owner, String ticketId) throws SQLException {
        try (var db = store.open()) {
            return Sqlite.list(db, "SELECT * FROM tickets WHERE owner = ? AND ticket_id = ?",
                            row -> new Ticket(row.getString("status"), row.getInt("changes")), owner.key(), ticketId)
                    .stream().findFirst().orElse(new Ticket("pending", 0));
        }
    }

    public List<ApplyAudit> audit(Owner owner, String eventId) throws SQLException {
        try (var db = store.open()) {
            return Sqlite.list(db, "SELECT * FROM apply_audit WHERE owner = ? AND event_id = ? ORDER BY at, rowid",
                    row -> new ApplyAudit(row.getString("event_id"), row.getString("decision"),
                            row.getString("request_id"), row.getString("trace_id"), row.getLong("at")),
                    owner.key(), eventId);
        }
    }
}
