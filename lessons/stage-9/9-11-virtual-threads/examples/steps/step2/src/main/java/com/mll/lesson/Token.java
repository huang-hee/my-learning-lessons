package com.mll.lesson;

import java.time.Instant;

/** 调用上游用的访问令牌，过了 expiresAt 就不能再用。 */
public record Token(String value, Instant expiresAt) {}
