package com.mll.bridge;

// region imports
import java.util.Optional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
// endregion imports

/** 处理收件箱里的回调：更新申请单，记审计。 */
@Service
public class InboxProcessor {
    private final Inbox inbox;
    private final ApprovalStore approvals;
    private final AuditLog audit;

    InboxProcessor(Inbox inbox, ApprovalStore approvals, AuditLog audit) {
        this.inbox = inbox;
        this.approvals = approvals;
        this.audit = audit;
    }

    // region process
    /** 处理一个，没有等着的返回 false。中途出错整个回滚，下次再来。 */
    @Transactional
    public boolean processNext() {
        Optional<EnterpriseEvent> next = inbox.lockNext();
        if (next.isEmpty()) return false;
        EnterpriseEvent event = next.get();
        EnterpriseUpdate update = event.update();
        if (approvals.apply(update)) {
            audit.append(update.approvalId(), AuditLog.ENTERPRISE,
                    "enterprise." + update.status().code(), update.externalId());
            inbox.finish(event.eventId(), "applied");
        } else {
            boolean known = approvals.find(update.approvalId()).isPresent();
            inbox.finish(event.eventId(), known ? "stale" : "unknown");
        }
        return true;
    }
    // endregion process
}
