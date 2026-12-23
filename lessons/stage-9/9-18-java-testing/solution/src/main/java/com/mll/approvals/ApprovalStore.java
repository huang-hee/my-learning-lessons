package com.mll.approvals;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface ApprovalStore {
    void insert(Approval approval);

    Optional<Approval> find(String id);

    /** 只改还在等待的。改到了返回 true，已经有结果了返回 false。 */
    boolean decide(String id, Approval.Status status);

    /** 这个用户还能决定的审批，快到期的在前。 */
    List<Approval> pending(String ownerId, Instant now);
}
