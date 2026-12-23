package com.mll.notify;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/** 自己的测试写在这里，连着真实的数据库和 Redis 运行。没有地址时跳过。 */
@SpringBootTest(properties = {"notify.workers=false", "logging.level.root=error"})
@EnabledIfEnvironmentVariable(named = "SPRING_DATA_REDIS_URL", matches = ".+")
class NotificationFlowTest {
    @Autowired
    private NotificationHandler handler;

    @Test
    void sameEventTwice() {
        var event = new NotifyEvent("e1", "s1", "ada", "run.succeeded", "周报写好了");
        assertTrue(handler.handle(event));
        assertFalse(handler.handle(event));
    }
}
