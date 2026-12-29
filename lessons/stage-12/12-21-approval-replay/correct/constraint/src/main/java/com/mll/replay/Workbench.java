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
import org.sqlite.SQLiteErrorCode;
import org.sqlite.SQLiteException;

/** 工作台：收到审批结果，写进自己的数据库。 */
public final class Workbench {
    private final Sqlite store;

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

    private static boolean duplicate(SQLException error) {
        return error instanceof SQLiteException sqlite
                && sqlite.getResultCode() == SQLiteErrorCode.SQLITE_CONSTRAINT_PRIMARYKEY;
    }

    public boolean receive(Message message, long now) throws SQLException {
        String key = message.owner().key();
        try (var db = store.open()) {
            db.setAutoCommit(false);
            Sqlite.write(db, "INSERT INTO inbox VALUES (?, ?, ?)", key, message.eventId(), content(message));
            Sqlite.write(db, "INSERT INTO apply_audit VALUES (?, ?, ?, ?, ?, ?)", key, message.eventId(),
                    message.decision(), message.requestId(), message.traceId(), now);
            Sqlite.write(db, "INSERT INTO tickets VALUES (?, ?, ?, 1)"
                    + " ON CONFLICT DO UPDATE SET status = excluded.status, changes = changes + 1",
                    key, message.ticketId(), message.decision());
            db.commit();
            return true;
        } catch (SQLException error) {
            if (!duplicate(error)) throw error;
        }
        try (var db = store.open()) {
            if (!content(message).equals(saved(db, key, message.eventId()))) throw new Problem(409, "内容不一样");
            return false;
        }
    }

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
