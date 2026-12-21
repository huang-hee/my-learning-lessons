package com.mll.replay;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

public final class ApprovalReplay {
    public record Scope(String tenantId, String subjectId, String workspaceId) {}
    public record Event(String eventId, String ticketId, String externalId, Decision decision) {}
    public enum Decision { APPROVED, REJECTED }
    public record Request(String requestId, String traceId) {}
    public record Approval(Event event, String status, String syncStatus) {}
    public record Delivery(String id, String status, int attempts, Instant nextAttemptAt) {}
    public record Receipt(String eventId, String deliveryId, int attempt, boolean delivered, Instant at) {}
    public record Audit(Scope owner, String eventId, String action, String deliveryId,
                        String previousDeliveryId, Request request, Instant at) {}

    private record Key(Scope owner, String eventId) {}

    private static final class Entry {
        final Event event;
        final String status;
        String syncStatus = "pending";
        Delivery delivery = new Delivery("delivery-1", "pending", 0, null);
        int deliveryNumber = 1;
        final List<Receipt> receipts = new ArrayList<>();
        final List<Decision> applied = new ArrayList<>();
        final List<Audit> audit = new ArrayList<>();

        Entry(Event event, String status) {
            this.event = event;
            this.status = status;
        }

        Approval snapshot() {
            return new Approval(event, status, syncStatus);
        }
    }

    private final Map<Key, Entry> entries = new HashMap<>();

    // #region 归属键
    private Key key(Scope owner, String eventId) {
        return new Key(Objects.requireNonNull(owner), eventId);
    }
    // #endregion 归属键

    // #region 记录审批
    public synchronized Approval register(Scope owner, Event event) {
        Key key = key(owner, event.eventId());
        Entry existing = entries.get(key);
        if (existing != null) {
            if (!existing.event.equals(event)) {
                throw new IllegalArgumentException("同一事件编号的审批内容已存在");
            }
            return existing.snapshot();
        }

        String status = switch (event.decision()) {
            case APPROVED -> "approved";
            case REJECTED -> "rejected";
        };
        Entry entry = new Entry(event, status);
        entries.put(key, entry);
        return entry.snapshot();
    }

    public synchronized Optional<Approval> find(Scope owner, String eventId) {
        return Optional.ofNullable(entries.get(key(owner, eventId))).map(Entry::snapshot);
    }
    // #endregion 记录审批

    // #region 读取投递
    public synchronized Optional<Delivery> currentDelivery(Scope owner, String eventId) {
        return Optional.ofNullable(entries.get(key(owner, eventId))).map(entry -> entry.delivery);
    }

    public synchronized List<Receipt> receipts(Scope owner, String eventId) {
        Entry entry = entries.get(key(owner, eventId));
        return entry == null ? List.of() : List.copyOf(entry.receipts);
    }
    // #endregion 读取投递

    // #region 尝试投递
    public synchronized Optional<Receipt> deliver(Scope owner, String eventId, String deliveryId,
                                                   boolean reachable, Instant at, Request request) {
        Entry entry = entries.get(key(owner, eventId));
        if (entry == null) {
            return Optional.empty();
        }
        Delivery current = entry.delivery;
        if (!current.id().equals(deliveryId)
                || current.status().equals("dead_letter") || current.status().equals("delivered")
                || (current.nextAttemptAt() != null && at.isBefore(current.nextAttemptAt()))) {
            return Optional.empty();
        }

        int attempt = current.attempts() + 1;
        Receipt receipt = new Receipt(eventId, deliveryId, attempt, reachable, at);
        entry.receipts.add(receipt);
        if (reachable) {
            receive(owner, eventId);
            entry.syncStatus = "synced";
            entry.delivery = new Delivery(deliveryId, "delivered", attempt, null);
        } else if (attempt == 3) {
            entry.delivery = new Delivery(deliveryId, "dead_letter", attempt, null);
        } else {
            entry.delivery = new Delivery(deliveryId, "retry_wait", attempt, at.plusSeconds(5L * attempt));
        }
        // #region 审计投递
        entry.audit.add(new Audit(owner, eventId, reachable ? "delivery_succeeded" : "delivery_failed",
                deliveryId, null, request, at));
        // #endregion 审计投递
        return Optional.of(receipt);
    }
    // #endregion 尝试投递

    // #region 重放死信
    public synchronized Optional<Delivery> replay(Scope owner, String eventId, String deadDeliveryId,
                                                    Instant at, Request request) {
        Entry entry = entries.get(key(owner, eventId));
        if (entry == null || !entry.delivery.status().equals("dead_letter")
                || !entry.delivery.id().equals(deadDeliveryId)) {
            return Optional.empty();
        }
        entry.deliveryNumber++;
        String replayId = "delivery-" + entry.deliveryNumber;
        entry.delivery = new Delivery(replayId, "pending", 0, at);
        // #region 审计重放
        entry.audit.add(new Audit(owner, eventId, "replay_requested", replayId, deadDeliveryId, request, at));
        // #endregion 审计重放
        return Optional.of(entry.delivery);
    }
    // #endregion 重放死信

    // #region 消费事件
    public synchronized boolean receive(Scope owner, String eventId) {
        Entry entry = entries.get(key(owner, eventId));
        if (entry == null || !entry.applied.isEmpty()) {
            return false;
        }
        entry.applied.add(entry.event.decision());
        return true;
    }

    public synchronized List<Decision> applied(Scope owner, String eventId) {
        Entry entry = entries.get(key(owner, eventId));
        return entry == null ? List.of() : List.copyOf(entry.applied);
    }
    // #endregion 消费事件

    // #region 读取审计
    public synchronized List<Audit> audit(Scope owner, String eventId) {
        Entry entry = entries.get(key(owner, eventId));
        return entry == null ? List.of() : List.copyOf(entry.audit);
    }
    // #endregion 读取审计

    // #region 故障演示
    public static void main(String[] args) {
        ApprovalReplay service = new ApprovalReplay();
        Scope owner = new Scope("tenant-1", "operator-1", "travel");
        Event event = new Event("evt-1", "WO-1001", "INC-123", Decision.APPROVED);
        Instant start = Instant.parse("2026-01-01T00:00:00Z");
        String traceId = "22222222222222222222222222222222";
        Request sender = new Request("req-worker", traceId);
        Request operator = new Request("req-replay", traceId);

        System.out.println("第 1 幕　企业审批决定与本地同步分别记录");
        Approval approval = service.register(owner, event);
        System.out.printf("%s → %s，企业=%s，工作台=%s，同步=%s%n",
                event.ticketId(), event.externalId(), event.decision(), approval.status(), approval.syncStatus());

        System.out.println("第 2 幕　下游连续三次失败");
        for (long seconds : List.of(0L, 5L, 15L)) {
            service.deliver(owner, event.eventId(), "delivery-1", false, start.plusSeconds(seconds), sender)
                    .ifPresent(receipt -> System.out.printf("%s #%d 投递失败%n",
                            receipt.deliveryId(), receipt.attempt()));
        }
        System.out.printf("投递=%s，工作台=%s，同步=%s%n",
                service.currentDelivery(owner, event.eventId()).map(Delivery::status).orElse("尚无投递"),
                approval.status(), service.find(owner, event.eventId()).map(Approval::syncStatus).orElse("未记录"));

        recovered(service, owner, event, start.plusSeconds(20), operator);
    }
    // #endregion 故障演示

    // #region 恢复演示
    private static void recovered(ApprovalReplay service, Scope owner, Event event, Instant at, Request operator) {
        System.out.println("第 3 幕　模拟下游恢复，重放原事件");
        service.replay(owner, event.eventId(), "delivery-1", at, operator).ifPresent(replay -> {
            Request sender = new Request("req-worker-replay", operator.traceId());
            service.deliver(owner, event.eventId(), replay.id(), true, at, sender)
                    .ifPresent(receipt -> System.out.printf("%s → %s #%d：事件=%s，投递成功%n",
                            "delivery-1", receipt.deliveryId(), receipt.attempt(), receipt.eventId()));
            boolean duplicateApplied = service.receive(owner, event.eventId());
            System.out.printf("重复消费写入=%s，写入次数=%d，旧失败回执=%d，同步=%s%n",
                    duplicateApplied, service.applied(owner, event.eventId()).size(),
                    service.receipts(owner, event.eventId()).stream().filter(receipt -> !receipt.delivered()).count(),
                    service.find(owner, event.eventId()).map(Approval::syncStatus).orElse("未记录"));
        });
        service.audit(owner, event.eventId()).stream()
                .filter(audit -> audit.action().equals("replay_requested"))
                .forEach(audit -> System.out.printf("审计：操作人=%s，请求=%s，Trace=%s%n",
                        audit.owner().subjectId(), audit.request().requestId(), audit.request().traceId()));
    }
    // #endregion 恢复演示

}
