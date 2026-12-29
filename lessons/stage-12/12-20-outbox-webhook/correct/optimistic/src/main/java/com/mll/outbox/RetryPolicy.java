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

    public Next after(int attempts, Enterprise.Reply reply, long now) {
        if (reply == null) return retry(attempts, 0, now, "网络错误");
        String error = "HTTP " + reply.status();
        return switch (reply.status()) {
            case 200, 201, 202, 204 -> new Next("sent", null, null);
            case 408, 429, 500, 502, 503, 504 ->
                    retry(attempts, reply.retryAfter() == null ? 0 : reply.retryAfter(), now, error);
            default -> new Next("dead_letter", null, error);
        };
    }

    private Next retry(int attempts, long asked, long now, String error) {
        if (attempts >= MAX_ATTEMPTS) return new Next("dead_letter", null, error);
        long most = attempts == 1 ? 10 : 20;
        long wait = Math.round(most / 2.0 + most / 2.0 * random.getAsDouble());
        return new Next("pending", now + Math.max(wait, Math.min(asked, MAX_WAIT)), error);
    }

}
