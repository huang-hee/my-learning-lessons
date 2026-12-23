package com.mll.sessions;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/** 自己的测试写在这里，连着真实的数据库运行。没有数据库地址时跳过。 */
@SpringBootTest
@EnabledIfEnvironmentVariable(named = "SPRING_DATASOURCE_URL", matches = ".+")
class SessionStoreTest {
    @Autowired
    private List<SessionStore> stores;

    @Test
    void createThenRead() {
        for (SessionStore store : stores) {
            String id = store.getClass().getSimpleName();
            store.create(id, "ada", "周报", Instant.now());
            assertEquals("周报", store.detail(id).title());
        }
    }
}
