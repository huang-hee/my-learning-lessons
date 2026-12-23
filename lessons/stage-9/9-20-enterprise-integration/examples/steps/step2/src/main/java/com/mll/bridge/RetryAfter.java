package com.mll.bridge;

import java.net.http.HttpHeaders;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;

/** 读响应头 Retry-After：对方要我们等多久再来。 */
final class RetryAfter {
    private RetryAfter() {}

    // region parse
    /** 两种写法：秒数，或者一个时刻。没有这个头、看不懂、时刻已经过了，都返回 0。 */
    static Duration parse(HttpHeaders headers, Instant now) {
        String text = headers.firstValue("Retry-After").orElse("").strip();
        if (text.matches("[0-9]{1,9}")) return Duration.ofSeconds(Long.parseLong(text));
        try {
            Instant at = ZonedDateTime
                    .parse(text, DateTimeFormatter.RFC_1123_DATE_TIME)
                    .toInstant();
            return at.isAfter(now) ? Duration.between(now, at) : Duration.ZERO;
        } catch (DateTimeException e) {
            return Duration.ZERO;
        }
    }
    // endregion parse
}
