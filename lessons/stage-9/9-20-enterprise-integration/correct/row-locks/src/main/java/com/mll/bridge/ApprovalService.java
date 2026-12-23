package com.mll.bridge;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 申请单的业务：提交、查看、决定、过期。 */
@Service
public class ApprovalService {
    /** fresh 为 false 时，approval 是同一个幂等键以前创建的那张。 */
    public record Creation(Approval approval, boolean fresh) {}

    private final ApprovalStore store;
    private final Outbox outbox;
    private final AuditLog audit;
    private final BridgeProperties settings;
    private final Clock clock;
    private final TransactionTemplate tx;

    ApprovalService(
            ApprovalStore store,
            Outbox outbox,
            AuditLog audit,
            BridgeProperties settings,
            Clock clock,
            PlatformTransactionManager manager) {
        this.tx = new TransactionTemplate(manager);
        this.store = store;
        this.outbox = outbox;
        this.audit = audit;
        this.settings = settings;
        this.clock = clock;
    }

    public Creation create(String applicant, String key, ApprovalDraft draft) {
        return tx.execute(status -> {
            Instant at = now();
            var one = new Approval("apr_" + UUID.randomUUID(), draft.ticketId(), draft.title(), applicant,
                    Approval.Status.PENDING, null, null, null, at, at.plus(settings.approvalTtl()), null,
                    Approval.SyncStatus.NONE);
            boolean fresh = store.insert(one, key);
            if (fresh) audit.append(one.id(), applicant, "approval.created", one.title());
            Approval kept = fresh ? one : store.findByKey(applicant, key).orElseThrow();
            if (!kept.sameContent(draft)) {
                throw new ApiException(HttpStatus.CONFLICT, "idempotency_conflict", "换个键");
            }
            return new Creation(kept, fresh);
        });
    }

    public List<Approval> list(Caller caller) {
        return store.list(caller);
    }

    public Approval read(Caller caller, String id) {
        return visible(caller, store.find(id));
    }

    private static Approval visible(Caller caller, java.util.Optional<Approval> found) {
        if (found.isEmpty()) throw ApiException.notFound();
        Approval one = found.get();
        if (!caller.approver() && !one.applicant().equals(caller.name())) throw ApiException.notFound();
        return one;
    }

    public List<AuditLog.Entry> audit(Caller caller, String id) {
        read(caller, id);
        return audit.of(id);
    }

    public Approval decide(Caller caller, String id, Decision decision) {
        return tx.execute(status -> {
            Approval one = visible(caller, store.lock(id));
            if (one.applicant().equals(caller.name())) {
                throw new ApiException(HttpStatus.FORBIDDEN, "self_approval", "自己的单子");
            }
            switch (one.status()) {
                case EXPIRED -> throw expired();
                case PENDING -> {
                    if (!one.expiresAt().isAfter(clock.instant())) throw expired();
                }
                default -> {
                    if (one.status() == decision.status() && one.decidedBy().equals(caller.name())) return one;
                    throw new ApiException(HttpStatus.CONFLICT, "approval_state_conflict", "来晚了");
                }
            }
            store.decide(id, decision.status(), caller.name(), decision.reason(), now());
            Approval done = store.find(id).orElseThrow();
            audit.append(id, caller.name(), "approval." + done.status().code(), decision.reason());
            outbox.append(done);
            return done;
        });
    }

    private static ApiException expired() {
        return new ApiException(HttpStatus.GONE, "approval_expired", "过期了");
    }

    public int expireOverdue() {
        return tx.execute(status -> {
            var ids = store.expire(now());
            ids.forEach(id -> audit.append(id, "system", "approval.expired", null));
            return ids.size();
        });
    }

    /** PostgreSQL 只存到微秒，先截掉，存进去和取出来才相等。 */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
