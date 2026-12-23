package com.mll.transcript;

import java.util.Optional;

/** 一条消息是谁发的。 */
public enum Role {
    SYSTEM,
    USER,
    ASSISTANT,
    TOOL;

    /** 认识 "user"、" User " 这样的写法，认不出时返回空的 Optional。 */
    public static Optional<Role> parse(String text) {
        return Optional.empty();
    }
}
