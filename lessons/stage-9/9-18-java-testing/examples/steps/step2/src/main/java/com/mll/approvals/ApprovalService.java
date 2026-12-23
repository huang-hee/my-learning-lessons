package com.mll.approvals;

import java.time.Clock;
import java.time.Duration;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;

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

    // region request
    /** 发起一次审批，十分钟内有效。 */
    public Approval request(String runId, String ownerId, String tool) {
        // PostgreSQL 只存到微秒，这里先截掉，存进去和取出来才相等
        var expiresAt = clock.instant().plus(LIFETIME).truncatedTo(ChronoUnit.MICROS);
        var approval = new Approval(
                UUID.randomUUID().toString(),
                runId,
                ownerId,
                tool,
                Approval.Status.PENDING,
                expiresAt);
        store.insert(approval);
        return approval;
    }
    // endregion request

    public List<Approval> pending(String userId) {
        return store.pending(userId, clock.instant());
    }

    // region decide
    /** 用户做出决定，运行接着执行。重复提交同一个决定不算错，但只恢复一次。 */
    public Approval decide(String id, String userId, boolean approved) {
        Approval approval = store.find(id)
                .filter(found -> found.ownerId().equals(userId))
                .orElseThrow(() -> new ApprovalNotFoundException(id));
        var wanted = approved ? Approval.Status.APPROVED : Approval.Status.DENIED;
        if (approval.status() == wanted) return approval;
        if (approval.status() != Approval.Status.PENDING) {
            throw new ApprovalConflictException(id);
        }
        // 到期的那一刻就算过期
        if (!clock.instant().isBefore(approval.expiresAt())) {
            throw new ApprovalExpiredException(id);
        }
        // 上面查过以后，别的请求可能抢先决定了
        if (!store.decide(id, wanted)) throw new ApprovalConflictException(id);
        resumer.resume(approval.runId(), approved);
        return approval.with(wanted);
    }
    // endregion decide
}
