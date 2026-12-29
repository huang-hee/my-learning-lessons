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

    // #region 决定下一步
    /** attempts：这是第几次投递，从 1 开始。reply 为 null 表示没有得到回答。 */
    public Next after(int attempts, Enterprise.Reply reply, long now) {
        if (reply != null && reply.status() / 100 == 2) return new Next("sent", null, null);

        String error = reply == null ? "没有得到回答" : "HTTP " + reply.status();
        if (!worthRetrying(reply) || attempts >= MAX_ATTEMPTS) {
            return new Next("dead_letter", null, error);
        }
        long base = FIRST_WAIT << (attempts - 1);
        long wait = base + (long) (random.getAsDouble() * base);
        if (reply != null && reply.retryAfter() != null) {
            wait = Math.max(wait, Math.min(reply.retryAfter(), MAX_WAIT));
        }
        return new Next("pending", now + wait, error);
    }
    // #endregion 决定下一步

    // #region 错误分类
    /** 过一会儿再发可能成功的：没有回答、对方忙、对方出错。其余的再发多少次都一样。 */
    private static boolean worthRetrying(Enterprise.Reply reply) {
        if (reply == null) return true;
        int status = reply.status();
        return status == 408 || status == 429 || status >= 500;
    }
    // #endregion 错误分类
}
