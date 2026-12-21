package com.mll.replay;

import com.mll.replay.ApprovalReplay.Approval;
import com.mll.replay.ApprovalReplay.Audit;
import com.mll.replay.ApprovalReplay.Decision;
import com.mll.replay.ApprovalReplay.Delivery;
import com.mll.replay.ApprovalReplay.Event;
import com.mll.replay.ApprovalReplay.Receipt;
import com.mll.replay.ApprovalReplay.Request;
import com.mll.replay.ApprovalReplay.Scope;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.api.extension.TestExecutionExceptionHandler;

@ExtendWith(ApprovalReplayTest.Feedback.class)
final class ApprovalReplayTest {
    private static final Instant START = Instant.parse("2026-03-09T11:00:00Z");
    private static final Request WORKER = new Request("worker-req", "12345678901234567890123456789012");
    private static final Request OPERATOR = new Request("operator-req", "23456789012345678901234567890123");
    private static final Scope OWNER = new Scope("travel", "reviewer", "cn");
    private static final Event EVENT = new Event("evt-79", "WO-1024", "INC-805", Decision.APPROVED);

    @Test
    void 企业批准映射为已批准且本地待同步() {
        ApprovalReplay service = new ApprovalReplay();
        Approval approval = service.register(OWNER, EVENT);
        equal("批准的审批决定映射不正确", "approved", approval.status());
        equal("还没有投递就改变了同步状态", "pending", approval.syncStatus());
        equal("工单与企业编号应能一起读回", Optional.of(approval), service.find(OWNER, EVENT.eventId()));
        equal("审批关联的原事件内容不完整", EVENT, approval.event());
    }

    @Test
    void 企业驳回映射为已驳回且本地待同步() {
        ApprovalReplay service = new ApprovalReplay();
        Event rejected = new Event("evt-80", "WO-1025", "INC-806", Decision.REJECTED);
        Approval approval = service.register(OWNER, rejected);
        equal("拒绝的审批决定映射不正确", "rejected", approval.status());
        equal("还没有投递就把拒绝结果记为已同步", "pending", approval.syncStatus());
        equal("读取审批时没有保留拒绝结果", Optional.of(approval), service.find(OWNER, rejected.eventId()));
    }

    @Test
    void 同一事件可以重复登记但内容冲突时保留原决定() {
        ApprovalReplay service = new ApprovalReplay();
        Approval approval = service.register(OWNER, EVENT);
        equal("相同审批再次登记应复用原结果", approval, service.register(OWNER, EVENT));
        List<Event> conflicts = List.of(
                new Event(EVENT.eventId(), EVENT.ticketId(), EVENT.externalId(), Decision.REJECTED),
                new Event(EVENT.eventId(), "WO-999", EVENT.externalId(), EVENT.decision()),
                new Event(EVENT.eventId(), EVENT.ticketId(), "INC-999", EVENT.decision()));
        for (Event changed : conflicts) {
            try {
                service.register(OWNER, changed);
                fail("同一事件号收到了变化的内容", "拒绝内容冲突", changed);
            } catch (IllegalArgumentException expected) {
                equal("拒绝冲突后原决定丢失", Optional.of(approval), service.find(OWNER, EVENT.eventId()));
            }
        }
    }

    @Test
    void 三次投递失败后进入死信并保留各次失败回执() {
        ApprovalReplay service = new ApprovalReplay();
        service.register(OWNER, EVENT);
        String delivery = firstDelivery(service).id();
        deliver(service, delivery, false, 0);
        equal("第一次失败后的可重试时间错误", START.plusSeconds(5), firstDelivery(service).nextAttemptAt());
        equal("第一次退避结束前又执行了投递", Optional.empty(), deliver(service, delivery, false, 4));
        deliver(service, delivery, false, 5);
        equal("第二次失败后的可重试时间错误", START.plusSeconds(15), firstDelivery(service).nextAttemptAt());
        equal("第二次退避结束前又执行了投递", Optional.empty(), deliver(service, delivery, false, 14));
        deliver(service, delivery, false, 15);
        equal("连续失败三次后投递仍可自动继续", "dead_letter", firstDelivery(service).status());
        equal("进入死信后仍尝试自动补发", Optional.empty(), deliver(service, delivery, true, 100));
        List<Receipt> expected = List.of(
                new Receipt(EVENT.eventId(), delivery, 1, false, START),
                new Receipt(EVENT.eventId(), delivery, 2, false, START.plusSeconds(5)),
                new Receipt(EVENT.eventId(), delivery, 3, false, START.plusSeconds(15)));
        equal("失败回执的编号、结果或时间不正确", expected, receipts(service));
        equal("投递死信影响了审批决定", "approved", snapshot(service).status());
        equal("投递尚未到达却标为已同步", "pending", snapshot(service).syncStatus());
    }

    @Test
    void 人工重放沿用事件编号开启新投递并保留旧回执() {
        ApprovalReplay service = new ApprovalReplay();
        service.register(OWNER, EVENT);
        String first = firstDelivery(service).id();
        equal("普通待投递记录也能被人工重放", Optional.empty(), replay(service, first));
        deadLetter(service, first);
        List<Receipt> previous = receipts(service);
        Delivery replay = required(replay(service, first), "达到死信后可人工重放");
        equal("重放仍使用死亡的投递编号", true, !first.equals(replay.id()));
        equal("新投递继承了旧投递的尝试次数", 0, replay.attempts());
        equal("重放覆盖了旧失败回执", previous, receipts(service));
        equal("同一旧投递被再次重放", Optional.empty(), replay(service, first));
        equal("迟到的旧投递改写了当前状态", Optional.empty(), deliver(service, first, true, 20));
        Receipt success = required(deliver(service, replay.id(), true, 20), "下游恢复后重放成功");
        equal("重放更换了事件或沿用了旧的尝试次数",
                new Receipt(EVENT.eventId(), replay.id(), 1, true, START.plusSeconds(20)), success);
        equal("送达后本地仍显示待同步", "synced", snapshot(service).syncStatus());
        equal("重复登记重置了同步状态", "synced", service.register(OWNER, EVENT).syncStatus());
        equal("成功送达仍覆盖旧审批", EVENT, snapshot(service).event());
        equal("送达后的回执数量错误", previous.size() + 1, receipts(service).size());
    }

    @Test
    void 同一事件重复到达只应用一次审批结果() {
        ApprovalReplay service = new ApprovalReplay();
        service.register(OWNER, EVENT);
        String id = firstDelivery(service).id();
        required(deliver(service, id, true, 0), "首次投递成功");
        equal("重复收件也执行了审批副作用", false, service.receive(OWNER, EVENT.eventId()));
        equal("只有一份审批结果应进入下游", List.of(Decision.APPROVED), service.applied(OWNER, EVENT.eventId()));
        equal("未知事件创建了副作用", false, service.receive(OWNER, "other"));

        Event rejected = new Event("evt-80", "WO-1025", "INC-806", Decision.REJECTED);
        service.register(OWNER, rejected);
        String rejectedDelivery = required(service.currentDelivery(OWNER, rejected.eventId()), "返回驳回回执的投递").id();
        required(service.deliver(OWNER, rejected.eventId(), rejectedDelivery, true, START, WORKER), "驳回回执投递成功");
        equal("驳回回执重复收件后再次写入", false, service.receive(OWNER, rejected.eventId()));
        equal("驳回回执应用后没有保留原决定", List.of(Decision.REJECTED),
                service.applied(OWNER, rejected.eventId()));
    }

    @Test
    void 审计保留操作人请求追踪与新旧投递编号() {
        ApprovalReplay service = new ApprovalReplay();
        service.register(OWNER, EVENT);
        String first = firstDelivery(service).id();
        deadLetter(service, first);
        List<Audit> old = List.of(
                audit("delivery_failed", first, null, WORKER, 0),
                audit("delivery_failed", first, null, WORKER, 5),
                audit("delivery_failed", first, null, WORKER, 15));
        List<Audit> readBefore = service.audit(OWNER, EVENT.eventId());
        equal("失败回执缺少对应审计", old, readBefore);
        Delivery replay = required(replay(service, first), "重放开启新投递");
        equal("重放后改变了之前读取的审计条目", old, readBefore);
        required(deliver(service, replay.id(), true, 20), "新投递成功");
        service.receive(OWNER, EVENT.eventId());
        equal("不能从审计串起原失败、人工重放和恢复",
                List.of(old.get(0), old.get(1), old.get(2),
                        audit("replay_requested", replay.id(), first, OPERATOR, 20),
                        audit("delivery_succeeded", replay.id(), null, WORKER, 20)),
                service.audit(OWNER, EVENT.eventId()));
    }

    @Test
    void 按租户用户和工作区隔离审批回执审计与重放() {
        ApprovalReplay service = new ApprovalReplay();
        service.register(OWNER, EVENT);
        String first = firstDelivery(service).id();
        deadLetter(service, first);
        List<Scope> others = List.of(
                new Scope("finance", "reviewer", "cn"),
                new Scope("travel", "another-user", "cn"),
                new Scope("travel", "reviewer", "eu"));
        for (Scope foreign : others) {
            equal("跨归属读取审批", Optional.empty(), service.find(foreign, EVENT.eventId()));
            equal("跨归属读取投递", Optional.empty(), service.currentDelivery(foreign, EVENT.eventId()));
            equal("跨归属读取回执", List.of(), service.receipts(foreign, EVENT.eventId()));
            equal("跨归属读取审计", List.of(), service.audit(foreign, EVENT.eventId()));
            equal("跨归属重放死信", Optional.empty(),
                    service.replay(foreign, EVENT.eventId(), first, START.plusSeconds(20), OPERATOR));
            equal("跨归属确认投递", Optional.empty(),
                    service.deliver(foreign, EVENT.eventId(), first, true, START.plusSeconds(20), WORKER));
            equal("跨归属应用审批事件", false, service.receive(foreign, EVENT.eventId()));
            equal("跨归属读取下游应用记录", List.of(), service.applied(foreign, EVENT.eventId()));
            Event rejected = new Event(EVENT.eventId(), EVENT.ticketId(), EVENT.externalId(), Decision.REJECTED);
            equal("另一归属不能用同一事件编号", "rejected", service.register(foreign, rejected).status());
        }
        equal("另一归属的事件覆盖了原审批", EVENT, snapshot(service).event());
        equal("另一归属的操作影响了原死信", "dead_letter", firstDelivery(service).status());
    }

    private static Delivery firstDelivery(ApprovalReplay service) {
        return required(service.currentDelivery(OWNER, EVENT.eventId()), "返回当前投递");
    }

    private static Approval snapshot(ApprovalReplay service) {
        return required(service.find(OWNER, EVENT.eventId()), "读回原审批");
    }

    private static List<Receipt> receipts(ApprovalReplay service) {
        return service.receipts(OWNER, EVENT.eventId());
    }

    private static Optional<Receipt> deliver(ApprovalReplay service, String id, boolean reachable, long seconds) {
        return service.deliver(OWNER, EVENT.eventId(), id, reachable, START.plusSeconds(seconds), WORKER);
    }

    private static void deadLetter(ApprovalReplay service, String id) {
        for (long seconds : List.of(0L, 5L, 15L)) {
            required(deliver(service, id, false, seconds), "记录第 " + seconds + " 秒的失败");
        }
    }

    private static Optional<Delivery> replay(ApprovalReplay service, String id) {
        return service.replay(OWNER, EVENT.eventId(), id, START.plusSeconds(20), OPERATOR);
    }

    private static Audit audit(String action, String id, String previous, Request request, long seconds) {
        return new Audit(OWNER, EVENT.eventId(), action, id, previous, request, START.plusSeconds(seconds));
    }

    private static <T> T required(Optional<T> actual, String expected) {
        return actual.orElseThrow(() -> new AssertionError(
                "没有读到本阶段的记录\n期望：" + expected + "\n实际：无记录"));
    }

    private static void equal(String situation, Object expected, Object actual) {
        if (!Objects.equals(expected, actual)) {
            fail(situation, expected, actual);
        }
    }

    private static void fail(String situation, Object expected, Object actual) {
        throw new AssertionError(situation + "\n期望：" + expected + "\n实际：" + actual);
    }

    static final class Feedback implements TestExecutionExceptionHandler {
        @Override
        public void handleTestExecutionException(ExtensionContext context, Throwable thrown) throws Throwable {
            if (thrown instanceof RuntimeException unexpected) {
                throw new AssertionError("执行这条要求时调用中断\n期望：" + context.getRequiredTestMethod().getName()
                        + "\n实际：发生 " + unexpected.getClass().getSimpleName(), unexpected);
            }
            throw thrown;
        }
    }
}
