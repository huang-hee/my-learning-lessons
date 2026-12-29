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
import java.util.Map;
import java.util.Optional;
import org.sqlite.SQLiteErrorCode;
import org.sqlite.SQLiteException;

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

    private static final Map<String, String> WORDS = Map.of("APPROVED", "approved", "REJECTED", "rejected");

    public static String toLocal(String enterpriseDecision) {
        String word = enterpriseDecision == null ? null : WORDS.get(enterpriseDecision);
        if (word == null) throw new Problem(422, "不认识的审批状态：" + enterpriseDecision);
        return word;
    }

    private static boolean duplicate(SQLException error) {
        return error instanceof SQLiteException sqlite
                && sqlite.getResultCode() == SQLiteErrorCode.SQLITE_CONSTRAINT_PRIMARYKEY;
    }

    public Receipt register(Owner owner, Approval approval, String requestId, String traceId, long now)
            throws SQLException {
        String key = owner.key();
        toLocal(approval.decision());
        try (var db = store.open()) {
            db.setAutoCommit(false);
            Sqlite.write(db, "INSERT INTO receipts VALUES (?, ?, ?, ?, ?, ?)", key, approval.eventId(),
                    approval.ticketId(), approval.externalId(), approval.decision(), traceId);
            Sqlite.write(db, "INSERT INTO rounds (owner, event_id, round, next_at, request_id) VALUES (?, ?, 1, ?, ?)",
                    key, approval.eventId(), now, requestId);
            db.commit();
        } catch (SQLException error) {
            if (!duplicate(error)) throw error;
        }
        Receipt saved = find(owner, approval.eventId());
        if (!approval.equals(saved.approval())) throw new Problem(409, "内容不一样");
        return saved;
    }

    /** 发送一条到期的投递，返回有没有可发的。发送时不占着数据库。 */
    public boolean deliverNext(long now, Target target) throws SQLException {
        var next = nextDue(now);
        if (next.isEmpty()) return false;
        Due due = next.get();
        String error = null;
        try {
            target.send(due.message(), now);
        } catch (IOException failure) {
            error = String.valueOf(failure.getMessage());
        }
        record(due, error, now);
        return true;
    }

    /** 这次尝试的记录和这一轮的新状态一起保存。error 是 null 表示送达。 */
    private void record(Due due, String error, long now) throws SQLException {
        String owner = due.message().owner().key();
        String eventId = due.message().eventId();
        String status = error == null ? "delivered" : due.attempt() >= MAX_ATTEMPTS ? "dead_letter" : "pending";
        Long nextAt = status.equals("pending") ? now + (FIRST_WAIT << (due.attempt() - 1)) : null;
        try (var db = store.open()) {
            db.setAutoCommit(false);
            try {
                Sqlite.write(db, "INSERT INTO attempts (owner, event_id, round, attempt, at, error)"
                        + " VALUES (?, ?, ?, ?, ?, ?)", owner, eventId, due.round(), due.attempt(), now, error);
                Sqlite.write(db, "UPDATE rounds SET status = ?, attempts = ?, next_at = ?"
                        + " WHERE owner = ? AND event_id = ? AND round = ?",
                        status, due.attempt(), nextAt, owner, eventId, due.round());
                db.commit();
            } catch (SQLException failure) {
                Sqlite.rollback(db, failure);
                throw failure;
            }
        }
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
        if (!operator.scopes().contains("approvals:write")) throw new Problem(403, "没有重放的权限");
        String key = operator.owner().key();
        try (var db = store.open()) {
            db.setAutoCommit(false);
            // 查和写在同一个事务里。两边都查过时，SQLite 只让其中一个往下写
            Receipt receipt = read(db, operator.owner(), eventId);
            if (receipt == null) throw new Problem(404, "没有这份回执");
            boolean dead = receipt.rounds().stream()
                    .anyMatch(each -> each.round() == round && each.status().equals("dead_letter"));
            if (!dead) throw new Problem(409, "这一轮不是死信");
            Sqlite.write(db, "INSERT INTO rounds (owner, event_id, round, next_at, request_id) VALUES (?, ?, ?, ?, ?)",
                    key, eventId, round + 1, now, operator.requestId());
            Sqlite.write(db, "INSERT INTO replay_audit VALUES (?, ?, ?, ?, ?, ?, ?)", key, eventId,
                    operator.actorId(), operator.requestId(), round, round + 1, now);
            db.commit();
            return round + 1;
        } catch (SQLException error) {
            if (duplicate(error)) throw new Problem(409, "已经有人重放过了");
            throw error;
        }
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
