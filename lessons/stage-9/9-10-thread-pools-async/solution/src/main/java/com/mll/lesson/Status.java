package com.mll.lesson;

/** 一次工具调用的结局。 */
public enum Status {
    OK,
    /** 工具抛出了异常或 Error。 */
    FAILED,
    /** 线程和队列都满了，没有接下。 */
    REJECTED,
    /** 超过了时限。 */
    TIMED_OUT,
    /** 关闭时还没做完。 */
    CANCELLED
}
