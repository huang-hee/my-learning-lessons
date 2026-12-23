package com.mll.transcript;

import java.util.Optional;

/** 一条消息是谁发的。 */
public enum Role {
    SYSTEM,
    USER,
    ASSISTANT,
    TOOL;

    // region parse
    /** 认识 "user"、" User " 这样的写法，认不出时返回空的 Optional。 */
    public static Optional<Role> parse(String text) {
        if (text == null) return Optional.empty();
        for (Role role : values()) {
            if (role.name().equalsIgnoreCase(text.strip())) return Optional.of(role);
        }
        return Optional.empty();
    }
    // endregion parse
}
