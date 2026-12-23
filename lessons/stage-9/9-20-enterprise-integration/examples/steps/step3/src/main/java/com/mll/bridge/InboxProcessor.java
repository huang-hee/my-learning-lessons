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

    /** 处理一个。没有等着的返回 false。中途出错整个回滚，它还在收件箱里，下次再来。 */
    public boolean processNext() {
        // TODO 第 4 步：取一个，更新申请单，记审计，标成处理过
        return false;
    }
}
