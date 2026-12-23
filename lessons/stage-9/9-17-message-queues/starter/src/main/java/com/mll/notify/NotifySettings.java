package com.mll.notify;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** application.yml 里 notify 开头的配置。consumer 是这个进程在消费组里的名字，不写就用进程号。 */
@ConfigurationProperties("notify")
public record NotifySettings(
        int partitions,
        Duration claimAfter,
        int maxAttempts,
        Duration retryDelay,
        int relayBatch,
        boolean workers,
        String consumer) {
    public NotifySettings {
        if (consumer == null) consumer = "notify-" + ProcessHandle.current().pid();
    }
}
