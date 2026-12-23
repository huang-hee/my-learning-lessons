package com.mll.agentcore.domain;

import java.util.UUID;

public final class Ids {

    private Ids() {}

    /** 带前缀的随机 id，如 run_3f2a…。UUID.randomUUID 用的是安全随机数，不会被猜到。 */
    public static String next(String prefix) {
        return prefix + "_" + UUID.randomUUID().toString().replace("-", "");
    }
}
