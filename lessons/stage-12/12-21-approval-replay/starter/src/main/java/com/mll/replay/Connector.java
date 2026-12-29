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

    /** 企业系统的词换成工作台的词。不认识的不猜。 */
    public static String toLocal(String enterpriseDecision) {
        // TODO 第 1 步：APPROVED、REJECTED 各换成什么，别的怎么办
        throw new UnsupportedOperationException("第 1 步：还没有写 toLocal");
    }

    /** 保存企业的决定，并安排第 1 轮投递。同一个事件再来一次，返回已有的回执。 */
    public Receipt register(Owner owner, Approval approval, String requestId, String traceId, long now)
            throws SQLException {
        // TODO 第 1 步：回执和第 1 轮放进同一个事务，重复登记时比较内容
        throw new UnsupportedOperationException("第 1 步：还没有写 register");
    }

    /** 发送一条到期的投递，返回有没有可发的。发送时不占着数据库。 */
    public boolean deliverNext(long now, Target target) throws SQLException {
        // TODO 第 2 步：用 nextDue 取一条，发出去，记下结果
        throw new UnsupportedOperationException("第 2 步：还没有写 deliverNext");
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

    /** 给第 round 轮死信再开一轮，返回新的轮次。旧的一轮原样留着。 */
    public int replay(Operator operator, String eventId, int round, long now) throws SQLException {
        // TODO 第 3 步：查权限，开新的一轮，写审计
        throw new UnsupportedOperationException("第 3 步：还没有写 replay");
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
