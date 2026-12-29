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

    // #region 四张表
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
    // #endregion 四张表

    /** 把消息交给工作台。对方没有明确说收到，就抛出 IOException。 */
    @FunctionalInterface
    public interface Target {
        void send(Message message, long now) throws IOException;
    }

    /** 取出来准备发的一轮。attempt 从 1 开始，是这一轮的第几次。 */
    private record Due(Message message, int round, int attempt) {}

    // #region 状态映射
    /** 企业系统的词换成工作台的词。不认识的不猜。 */
    public static String toLocal(String enterpriseDecision) {
        return switch (enterpriseDecision) {
            case "APPROVED" -> "approved";
            case "REJECTED" -> "rejected";
            case null, default -> throw new Problem(422, "不认识的审批状态：" + enterpriseDecision);
        };
    }
    // #endregion 状态映射

    // #region 登记
    /** 保存企业的决定，并安排第 1 轮投递。同一个事件再来一次，返回已有的回执。 */
    public Receipt register(Owner owner, Approval approval, String requestId, String traceId, long now)
            throws SQLException {
        toLocal(approval.decision());
        try (var db = store.open()) {
            db.setAutoCommit(false);
            try {
                int inserted = Sqlite.write(db, """
                        INSERT INTO receipts (owner, event_id, ticket_id, external_id, decision, trace_id)
                        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
                        """, owner.key(), approval.eventId(), approval.ticketId(), approval.externalId(),
                        approval.decision(), traceId);
                if (inserted == 1) {
                    Sqlite.write(db, "INSERT INTO rounds (owner, event_id, round, next_at, request_id)"
                            + " VALUES (?, ?, 1, ?, ?)", owner.key(), approval.eventId(), now, requestId);
                }
                Receipt saved = read(db, owner, approval.eventId());
                if (!saved.approval().equals(approval)) {
                    throw new Problem(409, "事件 " + approval.eventId() + " 已经登记过，内容不一样");
                }
                db.commit();
                return saved;
            } catch (SQLException | Problem error) {
                Sqlite.rollback(db, error);
                throw error;
            }
        }
    }
    // #endregion 登记

    // #region 投递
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
    // #endregion 投递

    // #region 记下结果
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
    // #endregion 记下结果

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

    // #region 人工重放
    /** 给第 round 轮死信再开一轮，返回新的轮次。旧的一轮原样留着。 */
    public int replay(Operator operator, String eventId, int round, long now) throws SQLException {
        if (!operator.scopes().contains("approvals:write")) throw new Problem(403, "没有重放审批回执的权限");
        String owner = operator.owner().key();
        try (var db = store.open()) {
            db.setAutoCommit(false);
            try {
                int opened = Sqlite.write(db, """
                        INSERT INTO rounds (owner, event_id, round, next_at, request_id)
                        SELECT owner, event_id, round + 1, ?, ? FROM rounds
                        WHERE owner = ? AND event_id = ? AND round = ? AND status = 'dead_letter'
                        ON CONFLICT DO NOTHING
                        """, now, operator.requestId(), owner, eventId, round);
                if (opened == 0) {
                    throw read(db, operator.owner(), eventId) == null
                            ? new Problem(404, "没有这份回执")
                            : new Problem(409, "第 " + round + " 轮不是当前的死信，刷新后再看");
                }
                Sqlite.write(db, "INSERT INTO replay_audit (owner, event_id, actor_id, request_id, from_round,"
                        + " to_round, at) VALUES (?, ?, ?, ?, ?, ?, ?)", owner, eventId, operator.actorId(),
                        operator.requestId(), round, round + 1, now);
                db.commit();
                return round + 1;
            } catch (SQLException | Problem error) {
                Sqlite.rollback(db, error);
                throw error;
            }
        }
    }
    // #endregion 人工重放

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
