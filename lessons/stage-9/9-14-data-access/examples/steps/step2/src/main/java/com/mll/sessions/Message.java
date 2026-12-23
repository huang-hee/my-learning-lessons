package com.mll.sessions;

import java.time.Instant;

/** 一条消息。role 是 user 或 assistant。 */
public record Message(String id, String role, String content, Instant createdAt) {}
