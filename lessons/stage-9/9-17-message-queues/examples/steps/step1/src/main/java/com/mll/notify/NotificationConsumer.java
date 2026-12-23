package com.mll.notify;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;

/** 从分区里取消息来处理。每个分区由一个线程反复调用 poll。 */
@Component
public class NotificationConsumer {
    private static final Logger log = LoggerFactory.getLogger(NotificationConsumer.class);
    private static final RedisScript<String> READ_NEXT =
            RedisScript.of(new ClassPathResource("read-next.lua"), String.class);

    private final StringRedisTemplate redis;
    private final StreamOperations<String, String, String> streams;
    private final Partitions partitions;
    private final NotificationHandler handler;
    private final DeadLetters deadLetters;
    private final NotifySettings settings;

    public NotificationConsumer(
            StringRedisTemplate redis,
            Partitions partitions,
            NotificationHandler handler,
            DeadLetters deadLetters,
            NotifySettings settings) {
        this.redis = redis;
        this.streams = redis.opsForStream();
        this.partitions = partitions;
        this.handler = handler;
        this.deadLetters = deadLetters;
        this.settings = settings;
    }

    /** 处理这个分区里最靠前的一条。这一次没有事可做时返回 false。 */
    public boolean poll(int partition) {
        throw new UnsupportedOperationException("TODO 第 2 步");
    }
}
