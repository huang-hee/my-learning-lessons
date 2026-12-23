package com.mll.lesson;

/** 一个会话的用量：调用次数、输入和输出的 token 数。 */
public record Usage(long calls, long inputTokens, long outputTokens) {
    public static final Usage ZERO = new Usage(0, 0, 0);

    public Usage plus(Usage other) {
        return new Usage(
                calls + other.calls,
                inputTokens + other.inputTokens,
                outputTokens + other.outputTokens);
    }
}
