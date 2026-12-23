package com.mll.lesson;

/** 审批的结果。 */
public enum Decision {
    APPROVED,
    REJECTED,
    /** 到时间了还没有人决定。 */
    EXPIRED
}
