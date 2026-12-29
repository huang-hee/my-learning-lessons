package com.mll.lesson;

import java.time.Instant;

/** 一张访问令牌，以及它在我们这边的时钟上什么时候到期。 */
record AccessToken(String value, Instant expiresAt) {
    @Override
    public String toString() {
        return "AccessToken[***, expiresAt=" + expiresAt + "]";
    }
}
