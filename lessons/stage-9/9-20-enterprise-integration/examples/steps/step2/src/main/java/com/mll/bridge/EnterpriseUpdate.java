package com.mll.bridge;

/**
 * 企业系统说：这张申请单在我们这边进行到哪里了。调用它得到的回答、它发来的回调，说的都是这件事。
 * sequence 是同一张申请单的第几次更新，越大越新。
 */
public record EnterpriseUpdate(
        String approvalId, String externalId, Status status, int sequence) {
    public enum Status {
        /** 已受理，分配了企业单号。 */
        ACCEPTED,
        /** 已办结。 */
        COMPLETED;

        String code() {
            return name().toLowerCase();
        }
    }
}
