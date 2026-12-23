package com.mll.bridge;

import com.fasterxml.jackson.annotation.JsonValue;
import java.time.Instant;

/** 一张申请单。时间都是 UTC。 */
public record Approval(
        String id,
        String ticketId,
        String title,
        String applicant,
        Status status,
        String reason,
        String decidedBy,
        Instant decidedAt,
        Instant createdAt,
        Instant expiresAt,
        String externalId,
        SyncStatus syncStatus) {

    // region status
    /** 主状态：只能从 PENDING 走到后面三个之一，走到了就不再变。 */
    public enum Status {
        PENDING, APPROVED, REJECTED, EXPIRED;

        /** 库里和 JSON 里都用小写。 */
        @JsonValue
        public String code() {
            return name().toLowerCase();
        }
    }

    /** 企业系统那边进行到哪里。NONE 是还没有决定，不用同步。 */
    public enum SyncStatus {
        NONE, PENDING, ACCEPTED, COMPLETED, FAILED;

        @JsonValue
        public String code() {
            return name().toLowerCase();
        }
    }
    // endregion status

    /** 申请人填写的内容和 draft 一样吗。 */
    public boolean sameContent(ApprovalDraft draft) {
        return ticketId.equals(draft.ticketId()) && title.equals(draft.title());
    }
}
