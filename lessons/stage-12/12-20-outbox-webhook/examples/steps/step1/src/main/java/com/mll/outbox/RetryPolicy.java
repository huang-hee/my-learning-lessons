package com.mll.outbox;

import java.util.function.DoubleSupplier;

/** 一次投递之后怎么办：完成、过一会儿再试，还是放弃。 */
public final class RetryPolicy {
    static final int MAX_ATTEMPTS = 3;
    private static final long FIRST_WAIT = 5;
    /** 对方要求等再久，也最多等一个小时。 */
    private static final long MAX_WAIT = 3600;

    private final DoubleSupplier random;

    /** random 每次返回 [0, 1) 里的一个数。正式运行用 Math::random，测试里可以固定。 */
    public RetryPolicy(DoubleSupplier random) {
        this.random = random;
    }

    /** status 是 sent、pending 或 dead_letter；只有 pending 才有 nextAt。 */
    public record Next(String status, Long nextAt, String error) {}

    /** attempts：这是第几次投递，从 1 开始。reply 为 null 表示没有得到回答。 */
    public Next after(int attempts, Enterprise.Reply reply, long now) {
        // TODO 第 4 步：分清临时和永久的错误，加上退避、抖动和次数上限。现在是失败了一律 5 秒后再来
        if (reply != null && reply.status() / 100 == 2) return new Next("sent", null, null);
        return new Next("pending", now + 5, reply == null ? "没有得到回答" : "HTTP " + reply.status());
    }
}
