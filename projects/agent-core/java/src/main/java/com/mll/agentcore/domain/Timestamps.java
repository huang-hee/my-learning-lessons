package com.mll.agentcore.domain;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;

public final class Timestamps {

    // Instant.toString 会省掉末尾的零，毫秒数恰好是 0 时格式就变了，所以写死三位
    private static final DateTimeFormatter FORMAT =
            DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);

    private Timestamps() {}

    public static String now() {
        return FORMAT.format(Instant.now());
    }
}
