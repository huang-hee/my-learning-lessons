package com.mll.replay;

import com.mll.replay.Model.Approval;
import com.mll.replay.Model.Operator;
import com.mll.replay.Model.Owner;
import com.mll.replay.Model.Problem;
import com.mll.replay.Model.Receipt;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

/** 示例程序：连接器和工作台各用一个 SQLite 文件。时间从 0 秒开始，手动拨动。已经写好。 */
public final class Demo {
    private static final Owner OWNER = new Owner("tenant-a", "user-1", "workspace-1");
    private static final Approval LODGING = new Approval("evt-1", "WO-1001", "INC-123", "APPROVED");
    private static final Approval TRAVEL = new Approval("evt-2", "WO-1002", "INC-124", "REJECTED");
    private static final Map<String, String> WORDS =
            Map.of("pending", "待同步", "approved", "已批准", "rejected", "已驳回");

    private final Path directory;
    private Connector connector;
    private Workbench workbench;
    private long now;
    /** 工作台停机 */
    private boolean down;
    /** 下一次先办完，再假装回答丢了 */
    private boolean loseNextAnswer;

    private record Line(long at, String text) {}

    private interface Act {
        void play() throws Exception;
    }

    private Demo(Path directory) throws SQLException {
        this.directory = directory;
        open();
    }

    public static void main(String[] args) throws Exception {
        Path directory = Files.createTempDirectory("mll-replay-");
        try {
            new Demo(directory).run();
        } finally {
            for (String file : List.of("connector.sqlite", "workbench.sqlite")) {
                Files.deleteIfExists(directory.resolve(file));
            }
            Files.deleteIfExists(directory);
        }
    }

    private void open() throws SQLException {
        connector = new Connector(directory.resolve("connector.sqlite"));
        workbench = new Workbench(directory.resolve("workbench.sqlite"));
    }

    private void run() {
        act("第 1 幕　企业批准了，工作台还没收到", () -> {
            connector.register(OWNER, LODGING, "req-create", "trace-7f3a", now);
            show(LODGING);
        });
        act("第 2 幕　工作台停机，三次都没送到", () -> {
            down = true;
            deliver();
            now = 5;
            deliver();
            now = 15;
            deliver();
            show(LODGING);
        });
        act("第 3 幕　工作台恢复，两边都重启过，人工重放", () -> {
            down = false;
            open();
            now = 600;
            replay(new Operator(OWNER, "viewer-3", Set.of("runs:read", "runs:write"), "req-denied"));
            replay(new Operator(OWNER, "operator-1", Set.of("runs:write", "approvals:write"), "req-replay"));
            replay(new Operator(OWNER, "operator-2", Set.of("runs:write", "approvals:write"), "req-late"));
        });
        act("第 4 幕　送到了，回答丢在路上，再送一次", () -> {
            loseNextAnswer = true;
            deliver();
            show(LODGING);
            now = 605;
            deliver();
            show(LODGING);
        });
        act("第 5 幕　按事件号查审计", () -> timeline(LODGING));
        act("第 6 幕　另一笔被驳回，也送到了", () -> {
            connector.register(OWNER, TRAVEL, "req-create-2", "trace-91bc", now);
            deliver();
            show(TRAVEL);
        });
    }

    // #region 送到工作台
    private void send(Model.Message message, long at) throws IOException {
        if (down) throw new IOException("HTTP 503");
        try {
            boolean first = workbench.receive(message, at);
            System.out.println("  工作台：" + (first ? "写入结果" : "以前写过，不再写"));
        } catch (SQLException | Problem error) {
            throw new IOException(error.getMessage(), error);
        }
        if (loseNextAnswer) {
            loseNextAnswer = false;
            throw new IOException("没有得到回答");
        }
    }
    // #endregion 送到工作台

    private void deliver() throws SQLException {
        if (!connector.deliverNext(now, this::send)) System.out.println("  没有到期的投递");
    }

    private void replay(Operator operator) throws SQLException {
        try {
            int round = connector.replay(operator, LODGING.eventId(), 1, now);
            System.out.println("  " + operator.actorId() + "：开启第 " + round + " 轮");
        } catch (Problem refused) {
            System.out.println("  " + operator.actorId() + "：" + refused.status() + "，" + refused.getMessage());
        }
    }

    private void show(Approval approval) throws SQLException {
        Receipt receipt = connector.find(OWNER, approval.eventId());
        if (receipt == null) {
            System.out.println("  " + approval.eventId() + "：还没有登记");
            return;
        }
        var ticket = workbench.ticket(OWNER, approval.ticketId());
        System.out.println("  " + approval.ticketId() + " ↔ " + approval.externalId()
                + "：企业决定=" + WORDS.get(receipt.decision()) + "，工作台=" + WORDS.get(ticket.status())
                + "（写过 " + ticket.changes() + " 次）");
        for (var round : receipt.rounds()) {
            System.out.println("    第 " + round.round() + " 轮：" + round.status() + "，试过 "
                    + round.attempts().size() + " 次");
        }
    }

    private void timeline(Approval approval) throws SQLException {
        Receipt receipt = connector.find(OWNER, approval.eventId());
        if (receipt == null) return;
        var attempts = receipt.rounds().stream().flatMap(round -> round.attempts().stream().map(each ->
                new Line(each.at(), "连接器　第 " + round.round() + " 轮第 " + each.attempt() + " 次："
                        + (each.error() == null ? "送达" : each.error()) + "　" + round.requestId())));
        var replays = connector.audit(OWNER, approval.eventId()).stream().map(each -> new Line(each.at(),
                "连接器　" + each.actorId() + " 重放，第 " + each.fromRound() + " 轮 → 第 " + each.toRound()
                        + " 轮　" + each.requestId()));
        var applied = workbench.audit(OWNER, approval.eventId()).stream().map(each -> new Line(each.at(),
                "工作台　应用 " + each.decision() + "　" + each.requestId()));
        System.out.println("  " + approval.eventId() + "，" + receipt.traceId());
        Stream.of(replays, applied, attempts).flatMap(lines -> lines).sorted(Comparator.comparingLong(Line::at))
                .forEach(line -> System.out.printf("  %4d 秒　%s%n", line.at(), line.text()));
    }

    private static void act(String title, Act act) {
        System.out.println(title);
        try {
            act.play();
        } catch (UnsupportedOperationException missing) {
            System.out.println("  （" + missing.getMessage() + "）");
        } catch (Exception error) {
            System.out.println("  出错了：" + error);
        }
    }
}
