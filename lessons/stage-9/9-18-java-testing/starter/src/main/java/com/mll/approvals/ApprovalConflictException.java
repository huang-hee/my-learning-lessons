package com.mll.approvals;

/** 已经有了不同的决定。 */
public class ApprovalConflictException extends RuntimeException {
    public ApprovalConflictException(String id) {
        super("已经有了别的决定：" + id);
    }
}
