package com.mll.transcript;

import java.util.Objects;

/** 一条消息。还没保存的草稿没有会话编号，conversationId 是 null。 */
public record Message(Long conversationId, Role role, String content, Money cost) {
    // region constructor
    public Message {
        Objects.requireNonNull(role, "role 不能是 null");
        Objects.requireNonNull(content, "content 不能是 null");
        if (cost == null) cost = Money.ZERO;
    }
    // endregion constructor
}
