package com.mll.sessions;

import java.time.Instant;

/** 会话列表里的一行。还没有消息时 lastMessage 是 null。 */
public record SessionSummary(
        String id,
        String title,
        int version,
        Instant updatedAt,
        String lastMessage) {}
