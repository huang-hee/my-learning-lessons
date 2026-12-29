package com.mll.replay;

import com.mll.replay.Model.Approval;
import com.mll.replay.Model.Attempt;
import com.mll.replay.Model.Message;
import com.mll.replay.Model.Operator;
import com.mll.replay.Model.Owner;
import com.mll.replay.Model.Problem;
import com.mll.replay.Model.Receipt;
import com.mll.replay.Model.ReplayAudit;
import com.mll.replay.Model.Round;
import java.io.IOException;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/** 企业连接器：保存企业的决定，把它投递给工作台，失败以后由人工重放。 */
public final class Connector {
    static final int MAX_ATTEMPTS = 3;
    private static final long FIRST_WAIT = 5;

    private final Sqlite store;

    public Connector(Path file) throws SQLException {
        store = new Sqlite(file);
        store.initialize("""
                CREATE TABLE IF NOT EXISTS receipts (
                    owner TEXT, event_id TEXT, ticket_id TEXT NOT NULL, external_id TEXT NOT NULL,
                    decision TEXT NOT NULL, trace_id TEXT NOT NULL,
                    PRIMARY KEY (owner, event_id)
                )
                """, """
                CREATE TABLE IF NOT EXISTS rounds (
                    owner TEXT, event_id TEXT, round INTEGER,
                    status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
                    next_at INTEGER, request_id TEXT NOT NULL,
                    PRIMARY KEY (owner, event_id, round)
                )
                """, """
                CREATE TABLE IF NOT EXISTS attempts (
                    owner TEXT, event_id TEXT, round INTEGER, attempt INTEGER,
                    at INTEGER NOT NULL, error TEXT,
                    PRIMARY KEY (owner, event_id, round, attempt)
                )
                """, """
                CREATE TABLE IF NOT EXISTS replay_audit (
                    owner TEXT NOT NULL, event_id TEXT NOT NULL, actor_id TEXT NOT NULL, request_id TEXT NOT NULL,
                    from_round INTEGER NOT NULL, to_round INTEGER NOT NULL, at INTEGER NOT NULL
                )
                """);
    }

    /** 把消息交给工作台。对方没有明确说收到，就抛出 IOException。 */
    @FunctionalInterface
    public interface Target {
        void send(Message message, long now) throws IOException;
    }

    /** 取出来准备发的一轮。attempt 从 1 开始，是这一轮的第几次。 */
    private record Due(Message message, int round, int attempt) {}

    public static String toLocal(String enterpriseDecision) {
        if ("APPROVED".equals(enterpriseDecision)) return "approved";
        if ("REJECTED".equals(enterpriseDecision)) return "rejected";
        throw new Problem(422, "企业系统给了没见过的状态 " + enterpriseDecision);
    }

    /** 先拿到写锁再动手，查和写之间别人插不进来。 */
    private interface Work<T> {
        T run(Connection db) throws SQLException;
    }

    private <T> T locked(Work<T> work) throws SQLException {
        try (var db = store.open(); var statement = db.createStatement()) {
            statement.execute("BEGIN IMMEDIATE");
            boolean done = false;
            try {
                T value = work.run(db);
                statement.execute("COMMIT");
                done = true;
                return value;
            } finally {
                if (!done) statement.execute("ROLLBACK");
            }
        }
    }

    public Receipt register(Owner owner, Approval approval, String requestId, String traceId, long now)
            throws SQLException {
        toLocal(approval.decision());
        return locked(db -> {
            Receipt existing = read(db, owner, approval.eventId());
            if (existing != null) {
                if (existing.approval().equals(approval)) return existing;
                throw new Problem(409, "事件号已经用在另一份审批上");
            }
            Sqlite.write(db, "INSERT INTO rounds (owner, event_id, round, next_at, request_id) VALUES (?, ?, ?, ?, ?)",
                    owner.key(), approval.eventId(), 1, now, requestId);
            Sqlite.write(db, "INSERT INTO receipts VALUES (?, ?, ?, ?, ?, ?)", owner.key(), approval.eventId(),
                    approval.ticketId(), approval.externalId(), approval.decision(), traceId);
            return read(db, owner, approval.eventId());
        });
    }

    public boolean deliverNext(long now, Target target) throws SQLException {
        Due due = nextDue(now).orElse(null);
        if (due == null) return false;
        String failure = null;
        try {
            target.send(due.message(), now);
        } catch (IOException error) {
            failure = error.getMessage() == null ? "没有说明" : error.getMessage();
        }
        finish(due, failure, now);
        return true;
    }

    private void finish(Due due, String failure, long now) throws SQLException {
        String key = due.message().owner().key();
        String event = due.message().eventId();
        locked(db -> {
            if (failure == null) {
                Sqlite.write(db, "UPDATE rounds SET status = 'delivered', next_at = NULL, attempts = ?"
                        + " WHERE owner = ? AND event_id = ? AND round = ?", due.attempt(), key, event, due.round());
            } else if (due.attempt() < MAX_ATTEMPTS) {
                long wait = due.attempt() == 1 ? FIRST_WAIT : 2 * FIRST_WAIT;
                Sqlite.write(db, "UPDATE rounds SET next_at = ?, attempts = ?"
                        + " WHERE owner = ? AND event_id = ? AND round = ?",
                        now + wait, due.attempt(), key, event, due.round());
            } else {
                Sqlite.write(db, "UPDATE rounds SET status = 'dead_letter', next_at = NULL, attempts = ?"
                        + " WHERE owner = ? AND event_id = ? AND round = ?", due.attempt(), key, event, due.round());
            }
            return Sqlite.write(db, "INSERT INTO attempts VALUES (?, ?, ?, ?, ?, ?)",
                    key, event, due.round(), due.attempt(), now, failure);
        });
    }

    /** 最早到期的一轮。已经写好：只有一个投递器，所以没有租约，见 12.20。 */
    private Optional<Due> nextDue(long now) throws SQLException {
        try (var db = store.open()) {
            return Sqlite.list(db, """
                    SELECT * FROM rounds JOIN receipts USING (owner, event_id)
                    WHERE status = 'pending' AND next_at <= ? ORDER BY next_at, event_id LIMIT 1
                    """, row -> {
                String[] owner = row.getString("owner").split("/");
                var message = new Message(new Owner(owner[0], owner[1], owner[2]), row.getString("event_id"),
                        row.getString("ticket_id"), row.getString("external_id"), toLocal(row.getString("decision")),
                        row.getString("request_id"), row.getString("trace_id"));
                return new Due(message, row.getInt("round"), row.getInt("attempts") + 1);
            }, now).stream().findFirst();
        }
    }

    public int replay(Operator operator, String eventId, int round, long now) throws SQLException {
        if (operator.scopes().stream().noneMatch("approvals:write"::equals)) throw new Problem(403, "没有权限");
        return locked(db -> {
            Receipt receipt = read(db, operator.owner(), eventId);
            if (receipt == null) throw new Problem(404, "找不到");
            Round latest = receipt.rounds().getLast();
            if (latest.round() != round || !latest.status().equals("dead_letter")) {
                throw new Problem(409, "现在是第 " + latest.round() + " 轮，" + latest.status());
            }
            String key = operator.owner().key();
            Sqlite.write(db, "INSERT INTO replay_audit VALUES (?, ?, ?, ?, ?, ?, ?)", key, eventId,
                    operator.actorId(), operator.requestId(), round, round + 1, now);
            Sqlite.write(db, "INSERT INTO rounds (owner, event_id, round, next_at, request_id) VALUES (?, ?, ?, ?, ?)",
                    key, eventId, round + 1, now, operator.requestId());
            return round + 1;
        });
    }

    /** 没有这份回执，或者不归 owner，都返回 null。已经写好，下面两个方法也是。 */
    public Receipt find(Owner owner, String eventId) throws SQLException {
        try (var db = store.open()) {
            return read(db, owner, eventId);
        }
    }

    public List<ReplayAudit> audit(Owner owner, String eventId) throws SQLException {
        try (var db = store.open()) {
            return Sqlite.list(db, "SELECT * FROM replay_audit WHERE owner = ? AND event_id = ? ORDER BY at, rowid",
                    row -> new ReplayAudit(row.getString("actor_id"), row.getString("request_id"),
                            row.getInt("from_round"), row.getInt("to_round"), row.getLong("at")),
                    owner.key(), eventId);
        }
    }

    private static Receipt read(Connection db, Owner owner, String eventId) throws SQLException {
        var rounds = new ArrayList<Round>();
        for (Round round : Sqlite.list(db, "SELECT * FROM rounds WHERE owner = ? AND event_id = ? ORDER BY round",
                row -> new Round(row.getInt("round"), row.getString("status"), Sqlite.nullableLong(row, "next_at"),
                        row.getString("request_id"), List.of()), owner.key(), eventId)) {
            var attempts = Sqlite.list(db, "SELECT * FROM attempts WHERE owner = ? AND event_id = ? AND round = ?"
                    + " ORDER BY attempt", row -> new Attempt(row.getInt("attempt"), row.getLong("at"),
                    row.getString("error")), owner.key(), eventId, round.round());
            rounds.add(new Round(round.round(), round.status(), round.nextAt(), round.requestId(), attempts));
        }
        return Sqlite.list(db, "SELECT * FROM receipts WHERE owner = ? AND event_id = ?", row -> new Receipt(
                        new Approval(eventId, row.getString("ticket_id"), row.getString("external_id"),
                                row.getString("decision")),
                        toLocal(row.getString("decision")), row.getString("trace_id"), List.copyOf(rounds)),
                owner.key(), eventId).stream().findFirst().orElse(null);
    }
}
