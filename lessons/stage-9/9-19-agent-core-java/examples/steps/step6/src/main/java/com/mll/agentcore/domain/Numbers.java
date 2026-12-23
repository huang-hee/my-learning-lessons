package com.mll.agentcore.domain;

import java.math.BigInteger;
import java.util.OptionalLong;

public final class Numbers {

    private Numbers() {}

    /**
     * 只含 0-9 的十进制数，在 min～max 之间才算数。
     * Long.parseLong 还接受 +5 和其他文字的数字（如全角的５），位数太多时抛异常；
     * BigInteger 没有位数限制，「100 个 9」这样的输入也只是超出范围，不会报错。
     */
    public static OptionalLong parse(String text, long min, long max) {
        if (!text.matches("[0-9]+")) {
            return OptionalLong.empty();
        }
        BigInteger value = new BigInteger(text);
        boolean inRange = value.compareTo(BigInteger.valueOf(min)) >= 0
                && value.compareTo(BigInteger.valueOf(max)) <= 0;
        return inRange ? OptionalLong.of(value.longValue()) : OptionalLong.empty();
    }
}
