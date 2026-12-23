package com.mll.approvals;

/** 过了期限才来决定。 */
public class ApprovalExpiredException extends RuntimeException {
    public ApprovalExpiredException(String id) {
        super("已经过期：" + id);
    }
}
