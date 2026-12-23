package com.mll.notify;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** 把发件箱里的事件转发到 Redis。 */
@Component
public class OutboxRelay {
    private final JdbcClient jdbc;
    private final StringRedisTemplate redis;
    private final Partitions partitions;
    private final NotifySettings settings;

    public OutboxRelay(
            JdbcClient jdbc,
            StringRedisTemplate redis,
            Partitions partitions,
            NotifySettings settings) {
        this.jdbc = jdbc;
        this.redis = redis;
        this.partitions = partitions;
        this.settings = settings;
    }

    /** 按写入的顺序转发一批还没发的事件，返回这次发了几条。 */
    public int relay() {
        throw new UnsupportedOperationException("TODO 第 1 步");
    }
}
