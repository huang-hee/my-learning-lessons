package com.mll.runs;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.List;
import javax.sql.DataSource;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.stereotype.Component;

/** 示例：pnpm lesson demo 9.15 会带着 demo 这个 profile 启动，逐幕走一遍。 */
@Component
@Profile("demo")
class Tour implements ApplicationRunner {
    private interface Action {
        void run() throws Exception;
    }

    private final RunService runs;
    private final NoteImporter importer;
    private final RunFeed feed;
    private final DataSource pool;
    private final JdbcClient jdbc;

    Tour(RunService runs, NoteImporter importer, RunFeed feed, DataSource pool) {
        this.runs = runs;
        this.importer = importer;
        this.feed = feed;
        this.pool = pool;
        this.jdbc = JdbcClient.create(pool);
    }

    @Override
    public void run(ApplicationArguments args) {
        feed.subscribe(event -> System.out.println("   订阅者收到 " + event.seq() + " " + event.type()
                + "，这时别的连接读到 " + committedEvents() + " 条事件"));
        act("第一幕：新建并执行一次运行", () -> runs.execute(runs.create("今天的安排")));
        act("第二幕：用户的消息是空的", () -> runs.create(""));
        act("第三幕：回复太长，run.completed 事件写不进去", () -> runs.execute(runs.create("长文")));
        act("第四幕：导入 5 条笔记，第 2 条没有内容", () -> {
            String runId = runs.create("导入笔记");
            System.out.println("   返回 " + importer.importAll(runId, List.of(
                    new Note("预算", "三万"), new Note("待办", ""), new Note("日程", "周一开会"),
                    new Note("名单", "八个人"), new Note("地点", "三楼"))));
        });
    }

    /** 另借一个连接来数，看到的是已经提交的。 */
    private int committedEvents() {
        try (Connection other = pool.getConnection()) {
            return JdbcClient.create(new SingleConnectionDataSource(other, true))
                    .sql("select count(*) from events")
                    .query(Integer.class)
                    .single();
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    private void act(String title, Action action) {
        System.out.println(title);
        jdbc.sql("truncate runs, messages, events, notes").update();
        try {
            action.run();
        } catch (Exception e) {
            System.out.println("   抛出 " + e.getClass().getSimpleName());
        }
        show("runs", "id || status", "status");
        show("messages", "id", "role || '：' || left(content, 20)");
        show("events", "seq", "seq || ' ' || type");
        show("notes", "id", "title");
    }

    private void show(String table, String order, String columns) {
        String text = jdbc.sql("select coalesce(string_agg(" + columns + ", '、' order by " + order + "), '（空）') from " + table)
                .query(String.class)
                .single();
        System.out.println("   " + table + "：" + text);
    }
}
