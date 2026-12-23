package com.mll.approvals;

import java.time.Instant;

/** Agent 想执行一个有风险的工具，先停下来等用户决定。 */
public record Approval(
        String id, String runId, String ownerId, String tool, Status status, Instant expiresAt) {
    public enum Status {
        PENDING,
        APPROVED,
        DENIED
    }

    public Approval with(Status status) {
        return new Approval(id, runId, ownerId, tool, status, expiresAt);
    }
}
