package com.mll.sessions;

import com.zaxxer.hikari.HikariDataSource;
import java.time.Instant;
import java.util.List;
import org.springframework.aop.support.AopUtils;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** 示例：pnpm lesson demo 9.14 会带着 demo 这个 profile 启动，把两种实现各走一遍。 */
@Component
@Profile("demo")
class Tour implements ApplicationRunner {
    private interface Action {
        void run() throws Exception;
    }

    private static final Instant START = Instant.parse("2026-01-02T08:00:00Z");

    private final List<SessionStore> stores;
    private final MessageImporter importer;
    private final HikariDataSource pool;
    private final JdbcClient jdbc;

    Tour(List<SessionStore> stores, MessageImporter importer, HikariDataSource pool, JdbcClient jdbc) {
        this.stores = stores;
        this.importer = importer;
        this.pool = pool;
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        for (SessionStore store : stores) {
            System.out.println("\n== " + AopUtils.getTargetClass(store).getSimpleName());
            jdbc.sql("delete from sessions").update();
            step("新建两个会话，各追加消息", () -> {
                store.create("s1", "ada", "周报", START);
                store.create("s2", "ada", "旅行计划", START.plusSeconds(60));
                store.append("s1", message("m1", "user", "帮我写周报", 120));
                store.append("s1", message("m2", "assistant", "好的，这周做了什么？", 125));
                store.append("s2", message("m3", "user", "去哪里好", 90));
            });
            step("列表，最近活跃的在前", () -> store.list(new SessionFilter("ada", null, 10))
                    .forEach(s -> System.out.println("   " + s.title() + "：" + s.lastMessage())));
            step("按关键词「旅行」筛选", () -> System.out.println(
                    "   " + store.list(new SessionFilter(null, "旅行", 10)).size() + " 个"));
            step("会话详情", () -> store.detail("s1").messages()
                    .forEach(m -> System.out.println("   " + m.role() + "：" + m.content())));
            step("甲和乙都读到第 0 版，先后改名", () -> {
                System.out.println("   甲：改成功了，现在是第 " + store.rename("s1", 0, "第 1 周周报") + " 版");
                store.rename("s1", 0, "周报（乙）");
            });
        }

        System.out.println("\n== MessageImporter");
        jdbc.sql("delete from messages").update();
        step("导入 3 条，第 3 条的 role 不对", () -> importer.importAll("s1", List.of(
                message("h1", "user", "第一条", 0),
                message("h2", "assistant", "第二条", 1),
                message("h3", "robot", "第三条", 2))));
        Object left = jdbc.sql("select count(*) from messages").query().singleValue();
        System.out.println("   表里有 " + left + " 条，连接池借出 "
                + pool.getHikariPoolMXBean().getActiveConnections() + " 个连接");
    }

    private static Message message(String id, String role, String content, long seconds) {
        return new Message(id, role, content, START.plusSeconds(seconds));
    }

    private static void step(String title, Action action) {
        System.out.println(title);
        try {
            action.run();
        } catch (Exception e) {
            String reason = String.valueOf(e.getMessage()).lines().findFirst().orElse("");
            System.out.println("   " + e.getClass().getSimpleName() + "：" + reason);
        }
    }
}
