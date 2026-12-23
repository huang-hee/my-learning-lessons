package com.mll.sessions;

import java.time.Instant;
import java.util.List;

/** 一个会话和它的全部消息，按时间从早到晚。 */
public record SessionDetail(
        String id,
        String ownerId,
        String title,
        int version,
        Instant updatedAt,
        List<Message> messages) {}
