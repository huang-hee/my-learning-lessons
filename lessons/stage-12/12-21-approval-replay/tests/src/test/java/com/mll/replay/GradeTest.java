package com.mll.replay;

import com.mll.replay.Model.ApplyAudit;
import com.mll.replay.Model.Approval;
import com.mll.replay.Model.Attempt;
import com.mll.replay.Model.Message;
import com.mll.replay.Model.Operator;
import com.mll.replay.Model.Owner;
import com.mll.replay.Model.Problem;
import com.mll.replay.Model.Receipt;
import com.mll.replay.Model.ReplayAudit;
import com.mll.replay.Model.Round;
import com.mll.replay.Model.Ticket;
import java.io.IOException;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.junit.jupiter.api.io.TempDir;

@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class GradeTest {
    private static final Duration LIMIT = Duration.ofSeconds(8);
    private static final long NOW = 1_800_000_000L;
    private static final Connector.Target DOWN = (message, now) -> {
        throw new IOException("HTTP 503");
    };

    @TempDir
    Path directory;

    private Owner owner;
    private Approval approval;

    @BeforeEach
    void prepare() {
        owner = new Owner("tenant-g", "user-g", "workspace-g");
        approval = new Approval("evt-grade-7", "WO-9020", "INC-907", "APPROVED");
    }

    // ---------- 第 1 步 ----------

    @Test
    @Order(1)
    @DisplayName("企业的审批状态换成工作台的词，不认识的状态拒绝登记")
    void mapsDecisions() throws Exception {
        Grade.equal("APPROVED 换错了", "approved", Connector.toLocal("APPROVED"));
        Grade.equal("REJECTED 换错了", "rejected", Connector.toLocal("REJECTED"));
        for (String unknown : List.of("WITHDRAWN", "PENDING", "approved", "")) {
            refused(422, "「" + unknown + "」不是认识的审批状态，不能猜成批准或驳回", () -> Connector.toLocal(unknown));
        }
        refused(422, "企业漏传了审批状态（null），不能当成批准或驳回，也不能让程序自己抛空指针", () -> Connector.toLocal(null));
        var connector = connector();
        refused(422, "登记一个不认识的状态", () -> connector.register(owner,
                new Approval("evt-odd", "WO-1", "INC-1", "WITHDRAWN"), "req-1", "trace-1", NOW));
        Grade.equal("被拒绝的登记留下了回执", null, connector.find(owner, "evt-odd"));
    }

    @Test
    @Order(2)
    @DisplayName("批准和驳回都如实保存，工作台收到之前是待同步")
    void savesDecision() throws Exception {
        connector().register(owner, approval, "req-create", "trace-g", NOW);
        connector().register(owner, new Approval("evt-no", "WO-2", "INC-2", "REJECTED"), "req-no", "trace-no", NOW);
        // 换一个对象重新打开，和进程重启一样
        Receipt saved = receipt(connector(), owner, "evt-grade-7");
        Grade.equal("企业给的原文不对", approval, saved.approval());
        Grade.equal("企业决定不对", "approved", saved.decision());
        Grade.equal("traceId 不对", "trace-g", saved.traceId());
        Grade.equal("登记以后应当有一轮待投递，马上就能发",
                List.of(new Round(1, "pending", NOW, "req-create", List.of())), saved.rounds());
        Grade.equal("驳回的决定不对", "rejected", receipt(connector(), owner, "evt-no").decision());
        Grade.equal("还没有送到，工作台应当是待同步", new Ticket("pending", 0), workbench().ticket(owner, "WO-9020"));
        execute("connector.sqlite", "CREATE TRIGGER broken BEFORE INSERT ON rounds "
                + "BEGIN SELECT RAISE(ABORT, '判题让这次写入失败'); END");
        var connector = connector();
        Grade.throwsException(SQLException.class, "第 1 轮写不进去，register 应当报告失败", () -> connector.register(
                owner, new Approval("evt-half", "WO-3", "INC-3", "APPROVED"), "req-3", "trace-3", NOW));
        Grade.equal("没有安排投递，回执却留下了：以后不会有人去送", null, connector.find(owner, "evt-half"));
    }

    @Test
    @Order(3)
    @DisplayName("同一个事件重复登记返回原来的回执，内容不同时报告冲突")
    void registersOnce() throws Exception {
        var connector = connector();
        Receipt first = connector.register(owner, approval, "req-create", "trace-g", NOW);
        Receipt again = connector().register(owner, approval, "req-again", "trace-again", NOW + 9);
        Grade.equal("重复登记应当返回原来的回执", first, again);
        for (Approval changed : List.of(
                new Approval("evt-grade-7", "WO-9020", "INC-907", "REJECTED"),
                new Approval("evt-grade-7", "WO-OTHER", "INC-907", "APPROVED"),
                new Approval("evt-grade-7", "WO-9020", "INC-OTHER", "APPROVED"))) {
            refused(409, "事件号相同、内容不同：" + changed,
                    () -> connector.register(owner, changed, "req-x", "trace-x", NOW));
        }
        Grade.equal("冲突的登记改动了原来的回执", first, connector.find(owner, "evt-grade-7"));
    }

    // ---------- 第 2 步 ----------

    @Test
    @Order(4)
    @DisplayName("连续三次失败进入死信，每次失败各留一条记录")
    void keepsFailures() throws Exception {
        dead(approval);
        Receipt saved = receipt(connector(), owner, "evt-grade-7");
        Grade.equal("三次失败以后，这一轮的记录不对", List.of(new Round(1, "dead_letter", null, "req-create", List.of(
                new Attempt(1, NOW, "HTTP 503"), new Attempt(2, NOW + 5, "HTTP 503"),
                new Attempt(3, NOW + 15, "HTTP 503")))), saved.rounds());
        Grade.equal("投递失败改动了企业的决定", "approved", saved.decision());
        Grade.equal("投递失败，工作台应当还是待同步", "pending", workbench().ticket(owner, "WO-9020").status());
    }

    @Test
    @Order(5)
    @DisplayName("没到时间、已经送达或进了死信的投递不再发送")
    void sendsOnlyWhenDue() throws Exception {
        var connector = connector();
        var sent = new ArrayList<Message>();
        Connector.Target ok = (message, now) -> sent.add(message);
        connector.register(owner, approval, "req-create", "trace-g", NOW + 60);
        Grade.equal("还没到时间，deliverNext 应当返回 false", false, connector.deliverNext(NOW + 59, ok));
        Grade.equal("到了时间，deliverNext 应当返回 true", true, connector.deliverNext(NOW + 60, ok));
        Grade.equal("发出去的消息不对", List.of(message(approval, "approved", "req-create", "trace-g")), sent);
        Round round = receipt(connector, owner, "evt-grade-7").rounds().getFirst();
        Grade.equal("送达以后的记录不对",
                new Round(1, "delivered", null, "req-create", List.of(new Attempt(1, NOW + 60, null))), round);
        Grade.equal("已经送达，又发了一次", false, connector.deliverNext(NOW + 9999, ok));

        var other = new Approval("evt-dead", "WO-2", "INC-2", "REJECTED");
        connector.register(owner, other, "req-2", "trace-2", NOW);
        connector.deliverNext(NOW, DOWN);
        Grade.equal("第 1 次失败后 5 秒才能再试", false, connector.deliverNext(NOW + 4, DOWN));
        Grade.equal("第 1 次失败后 5 秒应当再试", true, connector.deliverNext(NOW + 5, DOWN));
        Grade.equal("第 2 次失败后 10 秒才能再试", false, connector.deliverNext(NOW + 14, DOWN));
        Grade.equal("第 2 次失败后 10 秒应当再试", true, connector.deliverNext(NOW + 15, DOWN));
        Grade.equal("进了死信还在自动发送", false, connector.deliverNext(NOW + 99_999, ok));
        Grade.equal("发送的次数不对", 1, sent.size());
    }

    // ---------- 第 3 步 ----------

    @Test
    @Order(6)
    @DisplayName("人工重放沿用事件号开启新的一轮，旧的失败记录都在")
    void replaysDeadLetter() throws Exception {
        dead(approval);
        var connector = connector();
        Round failed = receipt(connector, owner, "evt-grade-7").rounds().getFirst();
        Grade.equal("重放第 1 轮，应当返回新的轮次", 2, connector.replay(operator("req-replay"), "evt-grade-7", 1, NOW + 600));
        Receipt opened = receipt(connector(), owner, "evt-grade-7");
        Grade.equal("重放以后的轮次不对，第 1 轮应当原样留着",
                List.of(failed, new Round(2, "pending", NOW + 600, "req-replay", List.of())), opened.rounds());
        Grade.equal("重放改动了企业给的内容", approval, opened.approval());
        refused(409, "第 2 轮还在投递，不能重放", () -> connector.replay(operator("req-x"), "evt-grade-7", 2, NOW + 601));
        refused(409, "第 1 轮已经重放过，不能再开一轮", () -> connector.replay(operator("req-x"), "evt-grade-7", 1, NOW + 601));
        refused(404, "没有这份回执", () -> connector.replay(operator("req-x"), "evt-missing", 1, NOW + 601));

        var sent = new ArrayList<Message>();
        connector.deliverNext(NOW + 600, (message, now) -> sent.add(message));
        Grade.equal("重放发出去的应当是原来的事件，请求号换成这次重放的",
                List.of(message(approval, "approved", "req-replay", "trace-g")), sent);
        Receipt done = receipt(connector, owner, "evt-grade-7");
        Grade.equal("送达以后，旧的失败记录变了", failed, done.rounds().getFirst());
        Grade.equal("新的一轮应当从第 1 次开始，并且已经送达",
                new Round(2, "delivered", null, "req-replay", List.of(new Attempt(1, NOW + 600, null))), done.rounds().get(1));
        refused(409, "已经送达，不能重放", () -> connector.replay(operator("req-x"), "evt-grade-7", 2, NOW + 700));
    }

    @Test
    @Order(7)
    @DisplayName("没有 approvals:write 权限不能重放，也不留下任何改动")
    void checksScope() throws Exception {
        dead(approval);
        var connector = connector();
        Receipt before = receipt(connector, owner, "evt-grade-7");
        for (Set<String> scopes : List.of(Set.<String>of(), Set.of("runs:read", "runs:write"), Set.of("approvals:read"))) {
            var reader = new Operator(owner, "viewer-3", scopes, "req-denied");
            refused(403, "权限是 " + scopes + " 的人不能重放", () -> connector.replay(reader, "evt-grade-7", 1, NOW + 600));
            refused(403, "权限是 " + scopes + " 的人重放一份不存在的回执（不能让他试出来有没有）",
                    () -> connector.replay(reader, "evt-missing", 1, NOW + 600));
        }
        Grade.equal("被拒绝的重放改动了回执", before, connector.find(owner, "evt-grade-7"));
        Grade.equal("被拒绝的重放留下了审计", List.of(), connector.audit(owner, "evt-grade-7"));
        Grade.equal("被拒绝的重放让回执又能发送了", false, connector.deliverNext(NOW + 600, DOWN));
    }

    @Test
    @Order(8)
    @DisplayName("两个人同时重放同一条死信，只开出一轮")
    void replaysOnce() throws Exception {
        dead(approval);
        var first = connector();
        var second = connector();
        var outcomes = together("connector.sqlite",
                () -> replayOrStatus(first, "operator-1", "req-a"), () -> replayOrStatus(second, "operator-2", "req-b"));
        Grade.equal("两个人同时重放，应当一个得到第 2 轮，另一个得到 409", List.of(2, 409),
                outcomes.stream().sorted().toList());
        Receipt after = receipt(first, owner, "evt-grade-7");
        Grade.equal("同时重放开出的轮次不对", List.of(1, 2), after.rounds().stream().map(Round::round).toList());
        Grade.equal("只开了一轮，审计也应当只有一条", 1, first.audit(owner, "evt-grade-7").size());
        Grade.equal("审计里的请求号和开启第 2 轮的请求号对不上",
                after.rounds().get(1).requestId(), first.audit(owner, "evt-grade-7").getFirst().requestId());
    }

    @Test
    @Order(9)
    @DisplayName("重放和它的审计一起保存，审计写不进去就不开新的一轮")
    void replaysWithAudit() throws Exception {
        dead(approval);
        var connector = connector();
        execute("connector.sqlite", "CREATE TRIGGER broken BEFORE INSERT ON replay_audit "
                + "BEGIN SELECT RAISE(ABORT, '判题让这次写入失败'); END");
        Grade.throwsException(SQLException.class, "审计写不进去，replay 应当报告失败",
                () -> connector.replay(operator("req-replay"), "evt-grade-7", 1, NOW + 600));
        Grade.equal("审计没有写成，却开了新的一轮：查不到是谁重放的", 1,
                receipt(connector, owner, "evt-grade-7").rounds().size());
        execute("connector.sqlite", "DROP TRIGGER broken");
        Grade.equal("审计恢复以后应当能重放", 2, connector.replay(operator("req-again"), "evt-grade-7", 1, NOW + 700));
        Grade.equal("重放的审计不对", List.of(new ReplayAudit("operator-1", "req-again", 1, 2, NOW + 700)),
                connector().audit(owner, "evt-grade-7"));
    }

    // ---------- 第 4 步 ----------

    @Test
    @Order(10)
    @DisplayName("同一个事件重复到达只应用一次，两个进程同时收到也一样")
    void appliesOnce() throws Exception {
        var first = workbench();
        var second = workbench();
        Message message = message(approval, "approved", "req-1", "trace-g");
        // 请求号不同，仍然是同一个事件
        Message again = message(approval, "approved", "req-2", "trace-g");
        var outcomes = together("workbench.sqlite", () -> first.receive(message, NOW), () -> second.receive(again, NOW));
        Grade.equal("两个进程同时收到同一个事件，应当只有一个写进去", List.of(false, true),
                outcomes.stream().sorted().toList());
        Grade.equal("两个进程同时收到同一个事件，工单写了不止一次", new Ticket("approved", 1), first.ticket(owner, "WO-9020"));
        Grade.equal("之后再收到一次，应当返回 false", false, workbench().receive(again, NOW + 60));
        Grade.equal("之后再收到一次，工单又写了一遍", new Ticket("approved", 1), first.ticket(owner, "WO-9020"));
        refused(409, "事件号相同、决定不同", () -> first.receive(message(approval, "rejected", "req-3", "trace-g"), NOW + 61));
        Grade.equal("冲突的消息改动了工单", new Ticket("approved", 1), first.ticket(owner, "WO-9020"));
        Grade.equal("应用一次，审计也应当只有一条", 1, first.audit(owner, "evt-grade-7").size());
    }

    @Test
    @Order(11)
    @DisplayName("应用结果和审计一起提交，应答前退出再重启也不会应用第二次")
    void survivesRestart() throws Exception {
        connector().register(owner, approval, "req-create", "trace-g", NOW);
        workbench();
        execute("workbench.sqlite", "CREATE TRIGGER broken BEFORE INSERT ON apply_audit "
                + "BEGIN SELECT RAISE(ABORT, '判题让这次写入失败'); END");
        Grade.throwsException(SQLException.class, "审计写不进去，receive 应当报告失败",
                () -> workbench().receive(message(approval, "approved", "req-create", "trace-g"), NOW));
        Grade.equal("审计没有写成，工单却改了", new Ticket("pending", 0), workbench().ticket(owner, "WO-9020"));
        execute("workbench.sqlite", "DROP TRIGGER broken");

        // 工作台已经提交，回答之前退出
        connector().deliverNext(NOW, (message, now) -> {
            Grade.equal("上一次没有写成，这次应当真的写进去", true, receive(workbench(), message, now));
            throw new IOException("没有得到回答");
        });
        Grade.equal("没有得到回答，应当再试", "pending",
                receipt(connector(), owner, "evt-grade-7").rounds().getFirst().status());
        // 两边都重新打开
        connector().deliverNext(NOW + 5, (message, now) ->
                Grade.equal("已经应用过，这次应当返回 false", false, receive(workbench(), message, now)));
        Grade.equal("再次收到以后应当记为送达", "delivered",
                receipt(connector(), owner, "evt-grade-7").rounds().getFirst().status());
        Grade.equal("重启以后工单被写了不止一次", new Ticket("approved", 1), workbench().ticket(owner, "WO-9020"));
    }

    @Test
    @Order(12)
    @DisplayName("按事件号能查出每次失败、谁重放的、哪次请求让工作台恢复")
    void tellsTheStory() throws Exception {
        dead(approval);
        connector().replay(operator("req-replay"), "evt-grade-7", 1, NOW + 600);
        connector().deliverNext(NOW + 600, (message, now) -> receive(workbench(), message, now));
        workbench().receive(message(approval, "approved", "req-later", "trace-g"), NOW + 900);

        Receipt saved = receipt(connector(), owner, "evt-grade-7");
        Grade.equal("每次失败的时间不对", List.of(NOW, NOW + 5, NOW + 15),
                saved.rounds().getFirst().attempts().stream().map(Attempt::at).toList());
        Grade.equal("重放的审计不对", List.of(new ReplayAudit("operator-1", "req-replay", 1, 2, NOW + 600)),
                connector().audit(owner, "evt-grade-7"));
        Grade.equal("第 2 轮记的请求号，应当是发起重放的那次", "req-replay", saved.rounds().get(1).requestId());
        Grade.equal("工作台的审计应当只有一条，请求号是重放的那次，traceId 是登记时的那个",
                List.of(new ApplyAudit("evt-grade-7", "approved", "req-replay", "trace-g", NOW + 600)),
                workbench().audit(owner, "evt-grade-7"));
    }

    @Test
    @Order(13)
    @DisplayName("换了租户、用户或工作区，读不到也改不了")
    void isolatesOwners() throws Exception {
        dead(approval);
        var connector = connector();
        var workbench = workbench();
        workbench.receive(message(approval, "approved", "req-1", "trace-g"), NOW);
        Receipt before = receipt(connector, owner, "evt-grade-7");
        for (Owner stranger : List.of(new Owner("tenant-x", "user-g", "workspace-g"),
                new Owner("tenant-g", "user-x", "workspace-g"), new Owner("tenant-g", "user-g", "workspace-x"))) {
            Grade.equal(stranger + " 读到了别人的回执", null, connector.find(stranger, "evt-grade-7"));
            var intruder = new Operator(stranger, "intruder", Set.of("approvals:write"), "req-intrude");
            refused(404, stranger + " 重放别人的死信，应当当作没有这份回执",
                    () -> connector.replay(intruder, "evt-grade-7", 1, NOW + 600));
            // 事件号可以碰巧相同，各归各的
            var mine = new Approval("evt-grade-7", "WO-9020", "INC-1", "REJECTED");
            connector.register(stranger, mine, "req-own", "trace-own", NOW + 999_999);
            Grade.equal(stranger + " 登记自己的回执以后，内容不对", mine, receipt(connector, stranger, "evt-grade-7").approval());
            Grade.equal(stranger + " 第一次收到自己的事件，应当写进去", true, workbench.receive(new Message(stranger,
                    "evt-grade-7", "WO-9020", "INC-1", "rejected", "req-own", "trace-own"), NOW));
            Grade.equal(stranger + " 的工单不对", new Ticket("rejected", 1), workbench.ticket(stranger, "WO-9020"));
        }
        Grade.equal("别人的操作改动了这份回执", before, connector.find(owner, "evt-grade-7"));
        Grade.equal("别人的操作改动了这张工单", new Ticket("approved", 1), workbench.ticket(owner, "WO-9020"));
        Grade.equal("别人的操作写进了这份回执的审计", List.of(), connector.audit(owner, "evt-grade-7"));
    }

    // ---------- 判题用的工具 ----------

    private Connector connector() throws SQLException {
        return new Connector(directory.resolve("connector.sqlite"));
    }

    private Workbench workbench() {
        try {
            return new Workbench(directory.resolve("workbench.sqlite"));
        } catch (SQLException error) {
            throw new IllegalStateException(error);
        }
    }

    private Operator operator(String requestId) {
        return new Operator(owner, "operator-1", Set.of("runs:write", "approvals:write"), requestId);
    }

    private Message message(Approval from, String decision, String requestId, String traceId) {
        return new Message(owner, from.eventId(), from.ticketId(), from.externalId(), decision, requestId, traceId);
    }

    /** 登记一份回执，让它连续失败三次。 */
    private void dead(Approval target) throws SQLException {
        var connector = connector();
        connector.register(owner, target, "req-create", "trace-g", NOW);
        for (long at : List.of(NOW, NOW + 5, NOW + 15)) {
            Grade.equal("第 " + (at - NOW) + " 秒应当有一次投递", true, connector.deliverNext(at, DOWN));
        }
        Grade.equal("三次失败以后应当进入死信", "dead_letter",
                receipt(connector, owner, target.eventId()).rounds().getFirst().status());
    }

    private static Receipt receipt(Connector connector, Owner owner, String eventId) throws SQLException {
        Receipt found = connector.find(owner, eventId);
        Grade.check(found != null, "找不到回执 " + eventId, "有一份回执", "没有");
        return found;
    }

    private static boolean receive(Workbench workbench, Message message, long now) {
        try {
            return workbench.receive(message, now);
        } catch (SQLException error) {
            throw new IllegalStateException(error);
        }
    }

    private int replayOrStatus(Connector connector, String actorId, String requestId) throws SQLException {
        try {
            return connector.replay(new Operator(owner, actorId, Set.of("approvals:write"), requestId),
                    "evt-grade-7", 1, NOW + 600);
        } catch (Problem refused) {
            return refused.status();
        }
    }

    private static void refused(int status, String event, Callable<?> call) {
        Problem problem = Grade.throwsException(Problem.class, event + "，应当抛出 Problem", call::call);
        Grade.equal(event + "，状态码不对", status, problem.status());
    }

    /**
     * 让两个调用在写入之前会合：判题先占住写锁，两边都能查，但谁也写不进去；等两边都停下来，再一起放行。
     * 先查后写、中间没有保护的写法，这时两边都已经查过了。
     */
    private <T> List<T> together(String file, Callable<T> left, Callable<T> right) throws Exception {
        var tasks = List.of(new FutureTask<>(left), new FutureTask<>(right));
        var threads = tasks.stream().map(task -> new Thread(task, "grade-background")).toList();
        try (var db = open(file); var statement = db.createStatement()) {
            statement.executeUpdate("BEGIN IMMEDIATE");
            for (Thread thread : threads) {
                thread.setDaemon(true);
                thread.start();
            }
            int still = 0;
            for (int i = 0; i < 60 && still < 8; i++) {
                Thread.sleep(25);
                still = threads.stream().allMatch(GradeTest::insideDatabase) ? still + 1 : 0;
            }
            statement.executeUpdate("ROLLBACK");
        }
        var results = new ArrayList<T>();
        for (int i = 0; i < 2; i++) {
            try {
                results.add(result(tasks.get(i)));
            } catch (SQLException busy) {
                // 数据库让其中一个让路，没有写坏。真实的发送方会再来一次
                if (!String.valueOf(busy.getMessage()).contains("BUSY")) throw busy;
                results.add(i == 0 ? left.call() : right.call());
            }
        }
        return results;
    }

    private static boolean insideDatabase(Thread thread) {
        return Arrays.stream(thread.getStackTrace()).limit(3)
                .anyMatch(frame -> frame.getClassName().equals("org.sqlite.core.NativeDB"));
    }

    private static <T> T result(FutureTask<T> task) throws Exception {
        try {
            return Grade.waitingFor("两个同时进行的调用返回", () -> task.get(LIMIT.toSeconds(), TimeUnit.SECONDS));
        } catch (ExecutionException failure) {
            if (failure.getCause() instanceof Exception exception) throw exception;
            if (failure.getCause() instanceof Error error) throw error;
            throw failure;
        }
    }

    private Connection open(String file) throws SQLException {
        return DriverManager.getConnection("jdbc:sqlite:" + directory.resolve(file).toAbsolutePath());
    }

    private void execute(String file, String sql) throws SQLException {
        try (var db = open(file); var statement = db.createStatement()) {
            statement.executeUpdate(sql);
        }
    }
}
