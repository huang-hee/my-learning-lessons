package com.mll.approvals;

/** 审批不存在，或者不是这个用户的。 */
public class ApprovalNotFoundException extends RuntimeException {
    public ApprovalNotFoundException(String id) {
        super("没有审批 " + id);
    }
}
