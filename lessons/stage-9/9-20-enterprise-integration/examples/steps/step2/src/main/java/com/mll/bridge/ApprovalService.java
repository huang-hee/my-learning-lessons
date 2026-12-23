package com.mll.bridge;

// region imports
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
// endregion imports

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

    ApprovalService(
            ApprovalStore store,
            Outbox outbox,
            AuditLog audit,
            BridgeProperties settings,
            Clock clock) {
        this.store = store;
        this.outbox = outbox;
        this.audit = audit;
        this.settings = settings;
        this.clock = clock;
    }

    // region create
    /** 提交申请。同一个人用同一个幂等键再提交同样的内容，得到原来那张。 */
    @Transactional
    public Creation create(
            String applicant, String idempotencyKey, ApprovalDraft draft) {
        Instant now = now();
        Approval fresh = new Approval(
                "apr_" + UUID.randomUUID(),
                draft.ticketId(), draft.title(), applicant,
                Approval.Status.PENDING, null, null, null,
                now, now.plus(settings.approvalTtl()),
                null, Approval.SyncStatus.NONE);
        if (store.insert(fresh, idempotencyKey)) {
            audit.append(
                    fresh.id(), applicant, "approval.created", draft.title());
            return new Creation(fresh, true);
        }
        Approval existing =
                store.findByKey(applicant, idempotencyKey).orElseThrow();
        if (!existing.sameContent(draft)) {
            throw new ApiException(HttpStatus.CONFLICT, "idempotency_conflict",
                    "这个 Idempotency-Key 已经用在另一张申请单上");
        }
        return new Creation(existing, false);
    }
    // endregion create

    public List<Approval> list(Caller caller) {
        return store.list(caller);
    }

    // region read
    /** 只有申请人自己和批准人看得到，别人得到的回答和不存在一样。 */
    public Approval read(Caller caller, String id) {
        return store.find(id)
                .filter(found -> caller.approver()
                        || found.applicant().equals(caller.name()))
                .orElseThrow(ApiException::notFound);
    }

    public List<AuditLog.Entry> audit(Caller caller, String id) {
        return audit.of(read(caller, id).id());
    }
    // endregion read

    // region decide
    /** 批准或拒绝。状态、发件箱、审计在同一个事务里。 */
    @Transactional
    public Approval decide(Caller caller, String id, Decision decision) {
        Approval approval = read(caller, id);
        if (approval.applicant().equals(caller.name())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "self_approval",
                    "不能处理自己提交的申请");
        }
        Approval.Status wanted = decision.status();
        if (!store.decide(id, wanted, caller.name(), decision.reason(), now())) {
            return alreadySettled(id, caller, wanted);
        }
        Approval decided = store.find(id).orElseThrow();
        outbox.append(decided);
        audit.append(
                id, caller.name(), "approval." + wanted.code(), decision.reason());
        return decided;
    }

    /** 没改到。同一个人重复提交同一个决定不算错，其余的说明原因。 */
    private Approval alreadySettled(
            String id, Caller caller, Approval.Status wanted) {
        Approval current = store.find(id).orElseThrow(ApiException::notFound);
        if (current.status() == wanted
                && caller.name().equals(current.decidedBy())) {
            return current;
        }
        // 到期了，但后台还没来得及改成 expired 的，也算过期
        if (current.status() == Approval.Status.EXPIRED
                || current.status() == Approval.Status.PENDING) {
            throw new ApiException(
                    HttpStatus.GONE, "approval_expired", "申请已经过期");
        }
        throw new ApiException(HttpStatus.CONFLICT, "approval_state_conflict",
                "申请已经由 " + current.decidedBy() + " 处理过");
    }
    // endregion decide

    // region expire
    /** 清理到期的申请，返回这次清理了几张。 */
    @Transactional
    public int expireOverdue() {
        List<String> expired = store.expire(now());
        for (String id : expired) {
            audit.append(id, AuditLog.SYSTEM, "approval.expired", "");
        }
        return expired.size();
    }
    // endregion expire

    /** PostgreSQL 只存到微秒，先截掉，存进去和取出来才相等。 */
    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }
}
