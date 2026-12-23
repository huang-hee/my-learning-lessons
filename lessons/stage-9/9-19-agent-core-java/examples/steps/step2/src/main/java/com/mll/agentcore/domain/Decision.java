package com.mll.agentcore.domain;

import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

/** 用户对一个工具调用的决定。 */
public enum Decision {
    APPROVE,
    REJECT;

    @JsonValue
    public String value() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static Decision of(String value) {
        return valueOf(value.toUpperCase(Locale.ROOT));
    }
}
