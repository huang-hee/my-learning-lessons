package com.mll.approvals;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;

/** 判题用：规则和练习里的一样，写法不同。绑死在实现细节上的测试会在这里失败。 */
@Service
public class ApprovalService {
    static final Duration LIFETIME = Duration.ofMinutes(10);

    private final ApprovalStore store;
    private final RunResumer resumer;
    private final Clock clock;

    public ApprovalService(ApprovalStore store, RunResumer resumer, Clock clock) {
        this.store = store;
        this.resumer = resumer;
        this.clock = clock;
    }

    public Approval request(String runId, String ownerId, String tool) {
        Instant now = Instant.now(clock).truncatedTo(ChronoUnit.MICROS);
        String id = "ap-" + UUID.randomUUID();
        store.insert(new Approval(id, runId, ownerId, tool, Approval.Status.PENDING, now.plus(LIFETIME)));
        return store.find(id).orElseThrow();
    }

    public List<Approval> pending(String userId) {
        return store.pending(userId, Instant.now(clock));
    }

    public Approval decide(String id, String userId, boolean approved) {
        Approval found = store.find(id).orElse(null);
        if (found == null || !userId.equals(found.ownerId())) throw new ApprovalNotFoundException(id);
        Approval.Status wanted = approved ? Approval.Status.APPROVED : Approval.Status.DENIED;
        return switch (found.status()) {
            case PENDING -> settle(found, wanted);
            case APPROVED, DENIED -> {
                if (found.status() != wanted) throw new ApprovalConflictException(id);
                yield store.find(id).orElseThrow();
            }
        };
    }

    private Approval settle(Approval found, Approval.Status wanted) {
        Duration left = Duration.between(Instant.now(clock), found.expiresAt());
        if (left.isZero() || left.isNegative()) throw new ApprovalExpiredException(found.id());
        boolean changed = store.decide(found.id(), wanted);
        if (!changed) throw new ApprovalConflictException(found.id());
        resumer.resume(found.runId(), wanted == Approval.Status.APPROVED);
        return store.find(found.id()).orElseThrow();
    }
}
