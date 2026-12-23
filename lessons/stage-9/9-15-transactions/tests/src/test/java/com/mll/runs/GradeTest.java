package com.mll.runs;

import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.UnaryOperator;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@SpringBootTest(classes = RunsApplication.class, properties = "logging.level.root=off")
@Import(GradeTest.JudgeModel.class)
class GradeTest {
    private static final JudgeDatabase DATABASE = JudgeDatabase.start();
    private static final String RUN = "run_judge";
    private static Connection judge;

    @DynamicPropertySource
    static void address(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> DATABASE.url);
        registry.add("spring.datasource.username", () -> DATABASE.user);
        registry.add("spring.datasource.password", () -> DATABASE.password);
    }

    @TestConfiguration
    static class JudgeModel {
        /** 每条用例换一个回复。 */
        private static volatile UnaryOperator<String> reply = question -> "好的";

        @Bean
        @Primary
        ModelClient judgeModelClient() {
            return question -> reply.apply(question);
        }

        /** 读完 application.yml 再改成判题要的大小，这样配置写错了照样启动不了。 */
        @Bean
        static BeanPostProcessor judgePool() {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String name) {
                    if (bean instanceof HikariDataSource pool) {
                        pool.setMaximumPoolSize(3);
                        pool.setConnectionTimeout(1000);
                    }
                    return bean;
                }
            };
        }
    }

    @Autowired
    private RunService runs;

    @Autowired
    private NoteService notes;

    @Autowired
    private NoteImporter importer;

    @Autowired
    private RunFeed feed;

    @Autowired
    private HikariDataSource pool;

    @BeforeAll
    static void connect() throws SQLException {
        judge = DATABASE.connect();
        execute("set lock_timeout = '3s'");
    }

    @AfterAll
    static void disconnect() throws SQLException {
        judge.close();
    }

    /** 每条用例从一次进行中的运行开始，它已经有一条用户的消息。 */
    @BeforeEach
    void seed() throws SQLException {
        JudgeModel.reply = question -> "好的";
        for (String table : List.of("runs", "messages", "events")) {
            execute("alter table " + table + " drop constraint if exists judge");
        }
        execute("drop trigger if exists judge_gate on notes");
        execute("truncate runs, messages, events, notes");
        execute("insert into runs (id) values ('" + RUN + "')");
        execute("insert into messages (run_id, role, content) values ('" + RUN + "', 'user', '问题')");
    }

    private static void execute(String sql) throws SQLException {
        try (var statement = judge.createStatement()) {
            statement.execute(sql);
        }
    }

    /** 临时加一条约束，让某一次写入失败。练习的代码事先检查不出来，只能靠事务撤销前面的写入。 */
    private static void refuse(String table, String check) throws SQLException {
        execute("alter table " + table + " add constraint judge check (" + check + ")");
    }

    /** 锁住 table，让 write 停在写这张表的地方，再从另一个连接看 sql 查不查得到写了一半的数据。 */
    private static void hidden(String situation, String table, Runnable write, String sql) throws Exception {
        Thread writer;
        String seen;
        try (Connection lock = DATABASE.connect();
                var statement = lock.createStatement()) {
            lock.setAutoCommit(false);
            statement.execute("lock table " + table + " in share mode");
            writer = Thread.ofVirtual().start(() -> {
                try {
                    write.run();
                } catch (RuntimeException ignored) {
                    // 写不写得成由别的检查管
                }
            });
            waitForLocks(1);
            seen = read(sql);
            lock.rollback();
        }
        writer.join();
        Grade.equal(
                situation + "，这时用另一个连接已经查得到前面写的。它们不在同一个事务里，别人会看到写了一半的数据，进程这时退出就补不上了",
                "（没有）",
                seen);
    }

    /** 等到有 count 处在等锁，最多等 2 秒。 */
    private static void waitForLocks(int count) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        while (System.nanoTime() < deadline
                && Integer.parseInt(read("select count(*) from pg_locks where not granted")) < count) {
            Thread.sleep(10);
        }
    }

    /** 查出一列，用顿号连起来，一行也没有时是（没有）。 */
    private static String read(String sql, String... values) throws SQLException {
        try (PreparedStatement query = judge.prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) query.setString(i + 1, values[i]);
            List<String> rows = new ArrayList<>();
            try (ResultSet found = query.executeQuery()) {
                while (found.next()) rows.add(found.getString(1));
            }
            return rows.isEmpty() ? "（没有）" : String.join("、", rows);
        }
    }

    private static String status(String runId) throws SQLException {
        return read("select status from runs where id = ?", runId);
    }

    private static String messages(String runId) throws SQLException {
        return read("select role || '：' || left(content, 12) from messages where run_id = ? order by id", runId);
    }

    private static String events(String runId) throws SQLException {
        return read("select type from events where run_id = ? order by seq", runId);
    }

    private static String savedNotes() throws SQLException {
        return read("select title from notes order by id");
    }

    private static String reason(Throwable error) {
        Throwable cause = error;
        while (cause.getCause() != null && cause.getCause() != cause) cause = cause.getCause();
        String text = String.valueOf(cause.getMessage()).lines().findFirst().orElse("");
        String name = error.getClass().getSimpleName();
        return "抛出 " + name + (cause == error ? "" : "，原因是 " + cause.getClass().getSimpleName()) + "：" + text;
    }

    @Test
    @DisplayName("新建运行时，运行、用户消息和 run.started 事件要么全部写入，要么一条都不留")
    void create() throws Exception {
        String runId;
        try {
            runId = runs.create("帮我订会议室");
        } catch (RuntimeException e) {
            throw Grade.failure("create(\"帮我订会议室\") 没有成功", "返回运行的编号，三条数据都写进去", reason(e));
        }
        Grade.equal("新建以后，运行的状态不对", "running", status(runId));
        Grade.equal("新建以后，这次运行的消息不对", "user：帮我订会议室", messages(runId));
        Grade.equal("新建以后，这次运行的事件不对", "run.started", events(runId));

        brokenCreate("消息是空的，messages 表不让写入", "", runId);
        refuse("messages", "content <> '写不进去'");
        brokenCreate("写用户消息时数据库报错", "写不进去", runId);
        seed();
        refuse("events", "type <> 'run.started'");
        brokenCreate("写 run.started 事件时数据库报错", "帮我订会议室", RUN);

        for (String table : List.of("messages", "events")) {
            seed();
            hidden(
                    "新建到一半，还没写进 " + table + " 表",
                    table,
                    () -> runs.create("帮我订会议室"),
                    "select id from runs where id <> '" + RUN + "'");
        }
    }

    private void brokenCreate(String situation, String input, String existing) throws SQLException {
        try {
            runs.create(input);
            throw Grade.failure(situation + "，create 却正常返回了", "抛出异常", "返回了编号");
        } catch (RuntimeException expected) {
            // 应当失败，下面看有没有留下写了一半的数据
        }
        Grade.equal(
                situation + "。新建到一半的运行却留在库里",
                "（没有）",
                read("select id from runs where id not in (?, ?)", RUN, existing));
        Grade.equal(
                situation + "。它的事件却留在库里",
                "（没有）",
                read("select type from events where run_id not in (?, ?)", RUN, existing));
    }

    @Test
    @DisplayName("运行结束时，状态、回复和 run.completed 事件要么全部写入，要么只留下失败的记录")
    void finish() throws Exception {
        run();
        Grade.equal("正常结束以后，运行的状态不对", "succeeded", status(RUN));
        Grade.equal("正常结束以后，这次运行的消息不对", "user：问题、assistant：好的", messages(RUN));
        Grade.equal("正常结束以后，这次运行的事件不对", "run.completed", events(RUN));

        seed();
        failedFinish("回复有 3000 个字，run.completed 事件写不进去（最多 2000 个字）", "长".repeat(3000));
        seed();
        failedFinish("回复是空的，messages 表不让写入", "");
        seed();
        refuse("events", "type <> 'run.completed'");
        failedFinish("写 run.completed 事件时数据库报错", "好的");
        seed();
        refuse("runs", "status <> 'succeeded'");
        failedFinish("把状态改成 succeeded 时数据库报错", "好的");

        seed();
        hidden("结束到一半，还没写进 events 表", "events", () -> runs.execute(RUN), """
                select '回复' from messages where role = 'assistant'
                union all select status from runs where status <> 'running'""");
        seed();
        hidden("结束到一半，还没写进 messages 表", "messages", () -> runs.execute(RUN), """
                select type from events
                union all select status from runs where status <> 'running'""");
    }

    private void failedFinish(String situation, String output) throws SQLException {
        JudgeModel.reply = question -> output;
        run();
        Grade.equal(situation + "。这次运行的状态不对", "failed", status(RUN));
        Grade.equal(situation + "。写了一半的回复或消息没有撤销", "user：问题", messages(RUN));
        Grade.equal(situation + "。事件和状态对不上", "run.failed", events(RUN));
    }

    private void run() {
        try {
            runs.execute(RUN);
        } catch (RuntimeException e) {
            throw Grade.failure("execute 把异常抛了出来", "把这次运行记成 failed，正常返回", reason(e));
        }
    }

    @Test
    @DisplayName("等待模型回复期间，不占用数据库连接")
    void modelOutsideTransaction() throws Exception {
        List<Integer> active = new CopyOnWriteArrayList<>();
        JudgeModel.reply = question -> {
            active.add(pool.getHikariPoolMXBean().getActiveConnections());
            return "好的";
        };
        run();
        Grade.equal("execute 应当正好调用一次模型", 1, active.size());
        Grade.equal("模型还没有回复时，这次运行占着的数据库连接数不对。模型要几秒才回复，连接会被占光", 0, active.get(0));
    }

    @Test
    @DisplayName("一次运行最多保存 3 条笔记，超出时抛出 NoteLimitException，没存成的笔记和事件都不留下")
    void limit() throws Exception {
        saveThree();
        Grade.equal("存了 3 条，库里的笔记不对", "一、二、三", savedNotes());
        String before = counters();
        Grade.throwsException(
                NoteLimitException.class, "存第 4 条笔记", () -> notes.save(RUN, new Note("四", "内容")));
        Grade.equal("第 4 条抛出了 NoteLimitException，库里的笔记不对", "一、二、三", savedNotes());
        Grade.equal(
                "第 4 条抛出了 NoteLimitException，库里的事件不对",
                "tool.completed、tool.completed、tool.completed",
                events(RUN));
        Grade.equal("第 4 条抛出了 NoteLimitException，runs 表里的计数却被改了，说明事务没有回滚", before, counters());

        seed();
        refuse("events", "type <> 'tool.completed'");
        try {
            notes.save(RUN, new Note("甲", "内容"));
            throw Grade.failure("写 tool.completed 事件时数据库报错，save 却正常返回了", "抛出异常", "正常返回");
        } catch (RuntimeException expected) {
            // 应当失败，下面看笔记有没有撤销
        }
        Grade.equal("写 tool.completed 事件时数据库报错，这条笔记却留在库里", "（没有）", savedNotes());

        seed();
        hidden("存一条笔记，事件还没写进 events 表", "events", () -> {
            try {
                notes.save(RUN, new Note("甲", "内容"));
            } catch (NoteLimitException e) {
                throw new IllegalStateException(e);
            }
        }, "select title from notes");
        savedTogether();
    }

    private static String counters() throws SQLException {
        return read("select 'last_seq=' || last_seq || '，note_count=' || note_count from runs where id = ?", RUN);
    }

    /** 已经有 2 条，再同时存 2 条。让先写完的停在提交那一步，等另一边也走到要等它的地方再放行，结果就和快慢无关。 */
    private void savedTogether() throws Exception {
        seed();
        notes.save(RUN, new Note("一", "内容"));
        notes.save(RUN, new Note("二", "内容"));
        // 从这里开始，写过笔记的事务在提交时等判题放行
        execute("""
                create or replace function judge_gate() returns trigger language plpgsql as $$
                begin
                  perform pg_advisory_xact_lock_shared(915);
                  return null;
                end $$""");
        execute("""
                create constraint trigger judge_gate after insert on notes
                deferrable initially deferred
                for each row execute function judge_gate()""");
        List<String> results = new CopyOnWriteArrayList<>();
        List<Thread> threads = new ArrayList<>();
        try (Connection gate = DATABASE.connect();
                var statement = gate.createStatement()) {
            statement.execute("select pg_advisory_lock(915)");
            for (String title : List.of("三", "四")) {
                threads.add(Thread.ofPlatform().daemon().start(() -> {
                    try {
                        notes.save(RUN, new Note(title, "内容"));
                        results.add("存进去了");
                    } catch (NoteLimitException e) {
                        results.add("超出上限");
                    } catch (RuntimeException e) {
                        results.add(reason(e));
                    }
                }));
            }
            waitForLocks(2);
        }
        for (Thread thread : threads) thread.join();
        List<String> sorted = results.stream().sorted().toList();
        Grade.equal("已经有 2 条笔记，再同时存 2 条，两次的结果不对。先存的提交以后，后存的才能数", List.of("存进去了", "超出上限"), sorted);
        Grade.equal(
                "已经有 2 条笔记，再同时存 2 条，库里的笔记数不对",
                "3",
                read("select count(*) from notes"));
    }

    private void saveThree() {
        for (String title : List.of("一", "二", "三")) {
            Grade.doesNotThrow("存前 3 条笔记不应当失败", () -> {
                notes.save(RUN, new Note(title, "内容"));
                return null;
            });
        }
    }

    @Test
    @DisplayName("批量导入时，存不进去的笔记只跳过自己，其余照常保存，并如实返回结果")
    void importNotes() throws Exception {
        List<Note> items = List.of(
                new Note("甲", "内容"), new Note("乙", ""), new Note("丙", "内容"), new Note("丁", "内容"), new Note("戊", "内容"));
        ImportResult result = importAll("导入 5 条：乙没有内容，戊超出了 3 条的上限", items);
        Grade.equal("导入以后库里的笔记不对（乙没有内容，戊超出上限）", "甲、丙、丁", savedNotes());
        Grade.equal("返回的结果和库里的对不上", new ImportResult(3, List.of("乙", "戊")), result);
        Grade.equal(
                "每条存进去的笔记应当有一个事件，没存进去的不应当有",
                "tool.completed、tool.completed、tool.completed",
                events(RUN));
    }

    private ImportResult importAll(String situation, List<Note> items) {
        try {
            return importer.importAll(RUN, items);
        } catch (RuntimeException e) {
            String kept = "";
            try {
                kept = "。库里的笔记：" + savedNotes();
            } catch (SQLException ignored) {
                // 读不到就不写这一句
            }
            throw Grade.failure(situation, "正常返回 ImportResult", reason(e) + kept);
        }
    }

    @Test
    @DisplayName("连接池只剩一个空闲连接时，批量导入也能完成")
    void oneConnection() throws Exception {
        List<Note> items = List.of(new Note("甲", "内容"), new Note("乙", ""), new Note("丙", "内容"));
        try (Connection a = pool.getConnection();
                Connection b = pool.getConnection()) {
            ImportResult result = importAll("连接池一共 3 个连接，借走 2 个以后再导入", items);
            Grade.equal(
                    "只剩一个空闲连接时，导入的结果不对。被跳过的那几条可能是没有借到连接",
                    new ImportResult(2, List.of("乙")),
                    result);
        }
        Grade.equal("只剩一个空闲连接时，导入以后库里的笔记不对", "甲、丙", savedNotes());
    }

    @Test
    @DisplayName("订阅者在事务提交之后才收到通知，这时别的连接已经读得到这条事件")
    void notifyAfterCommit() throws Exception {
        List<String> heard = new CopyOnWriteArrayList<>();
        Runnable cancel = feed.subscribe(event -> {
            try {
                String type = read("select type from events where run_id = ? and seq = " + event.seq(), event.runId());
                heard.add(event.type() + (type.equals(event.type()) ? "，读得到" : "，读不到"));
            } catch (SQLException e) {
                heard.add(event.type() + "，读取时出错");
            }
        });
        try {
            notes.save(RUN, new Note("甲", "内容"));
            run();
            List<String> expected = List.of("tool.completed，读得到", "run.completed，读得到");
            Grade.eventually(
                    Duration.ofSeconds(2),
                    "存一条笔记，再结束运行。订阅者收到通知时，用另一个连接去读这条事件",
                    expected,
                    () -> List.copyOf(heard),
                    expected::equals);
        } finally {
            cancel.run();
        }
    }

    @Test
    @DisplayName("事务回滚时，订阅者收不到通知")
    void silentOnRollback() throws Exception {
        List<String> heard = new CopyOnWriteArrayList<>();
        Runnable cancel = feed.subscribe(event -> heard.add(event.type() + "（" + event.data() + "）"));
        try {
            saveThree();
            try {
                notes.save(RUN, new Note("四", "内容"));
            } catch (NoteLimitException expected) {
                // 超出上限，整个事务应当回滚
            }
            importAll("已经存满 3 条，再导入一条", List.of(new Note("五", "内容")));
            JudgeModel.reply = question -> "";
            run();
            // 最后这条 run.failed 是提交了的，等到它就说明前面的都已经发完
            Grade.eventually(
                    Duration.ofSeconds(2),
                    "运行失败以后，订阅者应当收到 run.failed",
                    "收到 run.failed",
                    () -> heard,
                    list -> list.stream().anyMatch(text -> text.startsWith("run.failed")));
        } finally {
            cancel.run();
        }
        List<String> types = heard.stream()
                .map(text -> text.startsWith("run.failed") ? "run.failed" : text)
                .toList();
        Grade.equal(
                "笔记四和批量导入的五超出上限，run.completed 写不进去，这些写入都撤销了，订阅者收到的却不对",
                List.of("tool.completed（一）", "tool.completed（二）", "tool.completed（三）", "run.failed"),
                types);
    }
}
