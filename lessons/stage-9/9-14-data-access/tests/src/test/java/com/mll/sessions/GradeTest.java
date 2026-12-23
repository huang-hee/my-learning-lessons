package com.mll.sessions;

import java.io.IOException;
import java.io.InputStream;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.IntStream;
import javax.sql.DataSource;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import mll.lessonkit.Grade;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.aop.support.AopUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.xml.sax.InputSource;
import org.xml.sax.SAXParseException;
import org.xml.sax.helpers.DefaultHandler;

@SpringBootTest(
        classes = SessionsApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
            "logging.level.root=error",
            "spring.datasource.hikari.maximum-pool-size=4",
            "spring.datasource.hikari.connection-timeout=2000"
        })
@Import(GradeTest.WatchConnections.class)
class GradeTest {
    private static final JudgeDatabase DATABASE = JudgeDatabase.start();
    private static final Instant START = Instant.parse("2026-01-02T08:00:00.123456Z");

    @DynamicPropertySource
    static void address(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", DATABASE.main::url);
        registry.add("spring.datasource.username", DATABASE.main::user);
        registry.add("spring.datasource.password", DATABASE.main::password);
    }

    @TestConfiguration
    static class WatchConnections {
        @Bean
        static BeanPostProcessor watchDataSource() {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String name) {
                    return bean instanceof DataSource pool ? new JudgeDataSource(pool) : bean;
                }
            };
        }
    }

    private interface Check {
        void run(SessionStore store, String name) throws Exception;
    }

    @Autowired
    private List<SessionStore> stores;

    @Autowired
    private MessageImporter importer;

    @Autowired
    private JudgeDataSource pool;

    // ---- 启动应用之前先看一遍文件：这几种错，启动失败的报错指不到真正的地方 ----

    private static final String RESOURCES = System.getenv().getOrDefault("MLL_JUDGE_DISPLAY", "") + "src/main/resources/";
    private static final Pattern VERSIONED = Pattern.compile("V(\\d+(?:[._]\\d+)*)__.+\\.sql");

    @BeforeAll
    static void readableFiles() throws Exception {
        Map<String, String> versions = new TreeMap<>();
        for (Resource file : resources("db/migration")) {
            String name = file.getFilename();
            Matcher matcher = VERSIONED.matcher(name);
            // R__ 开头的是每次内容变了就重新执行的脚本
            if (name.matches("R__.+\\.sql")) continue;
            Grade.check(
                    matcher.matches(),
                    "这个文件的名字 Flyway 不认识，会直接跳过，里面的改动没有执行",
                    "V、版本号、两个下划线、说明、.sql，如 V2__add_session_version.sql",
                    RESOURCES + "db/migration/" + name);
            String other = versions.putIfAbsent(matcher.group(1), name);
            Grade.check(
                    other == null,
                    "两个迁移文件的版本号一样，Flyway 不知道先执行哪个，应用起不来",
                    "每个文件一个新的版本号，依次加一",
                    RESOURCES + "db/migration/ 里有 " + other + " 和 " + name);
        }
        for (Resource file : resources("mapper")) wellFormed(file);
    }

    private static Resource[] resources(String folder) throws IOException {
        return new PathMatchingResourcePatternResolver().getResources("classpath*:" + folder + "/*.*");
    }

    private static void wellFormed(Resource file) throws Exception {
        DocumentBuilder builder = DocumentBuilderFactory.newInstance().newDocumentBuilder();
        // 只看写得对不对，不去联网取 DTD
        builder.setEntityResolver((publicId, systemId) -> new InputSource(new java.io.StringReader("")));
        builder.setErrorHandler(new DefaultHandler());
        try (InputStream in = file.getInputStream()) {
            builder.parse(in);
        } catch (SAXParseException e) {
            throw Grade.failure(
                    "映射文件不是合法的 XML，应用起不来。SQL 里的 < 要写成 &lt;，& 要写成 &amp;",
                    "能按 XML 读出来",
                    RESOURCES + "mapper/" + file.getFilename() + " 第 " + e.getLineNumber() + " 行：" + e.getMessage());
        }
    }

    @BeforeEach
    void clean() throws SQLException {
        pool.takeBack();
        clear();
    }

    /** 两种实现各跑一遍，每次都从空表开始。 */
    private void eachStore(Check check) throws Exception {
        List<SessionStore> sorted = stores.stream().sorted(Comparator.comparing(GradeTest::nameOf)).toList();
        List<String> names = sorted.stream().map(GradeTest::nameOf).toList();
        Grade.check(
                names.contains("JpaSessionStore") && names.contains("MyBatisSessionStore"),
                "两种实现都要有",
                "容器里有 JpaSessionStore 和 MyBatisSessionStore",
                names);
        for (SessionStore store : sorted) {
            clear();
            check.run(store, nameOf(store));
        }
    }

    private static String nameOf(SessionStore store) {
        return AopUtils.getTargetClass(store).getSimpleName();
    }

    private static void clear() throws SQLException {
        update(DATABASE.main, "delete from sessions");
    }

    @Test
    @DisplayName("升级迁移：已有的会话和消息都保留，版本号从 0 开始，消息表有按会话的索引；不改动已经执行过的 V1")
    void migration() throws Exception {
        JudgeDatabase.Address old = DATABASE.create();
        flyway(old, "classpath:judge/migration").migrate();
        update(old, "insert into sessions values ('old', 'ada', '旧会话', now(), now())");
        update(old, "insert into messages values ('m-old', 'old', 'user', '旧消息', now())");
        try {
            flyway(old, "classpath:db/migration").migrate();
        } catch (FlywayException e) {
            throw Grade.failure(
                    "拿一个已经执行过 V1、里面有数据的库来升级，没有成功",
                    "只新增 V2，V1 保持原样，旧数据也能通过",
                    e.getMessage().strip().replaceAll("[^\\s(]*/target/classes/", RESOURCES));
        }
        // 只看这几列在不在：读者另外加的列不算错
        Grade.equal(
                "升级以后会话表少了列",
                "created_at、id、owner_id、title、updated_at、version",
                query(old, """
                        select string_agg(column_name, '、' order by column_name)
                        from information_schema.columns where table_name = 'sessions'
                        and column_name in ('created_at', 'id', 'owner_id', 'title', 'updated_at', 'version')
                        """));
        Grade.check(
                !"0".equals(query(old, "select count(*) from pg_indexes where tablename = 'messages' "
                        + "and indexdef like '%(session_id%'")),
                "升级以后，messages 表没有以 session_id 开头的索引，取一个会话的消息要扫完整张表",
                "V2 里建一个索引，第一列是 session_id",
                query(old, "select string_agg(indexdef, '；') from pg_indexes where tablename = 'messages'"));
        Grade.equal("旧会话的标题和版本号不对", "旧会话 0", query(old, "select title || ' ' || version from sessions"));
        Grade.equal("旧消息没有保留", "旧消息", query(old, "select content from messages"));
        Grade.equal(
                "version 列应当不允许为空", "NO",
                query(old, "select is_nullable from information_schema.columns "
                        + "where table_name = 'sessions' and column_name = 'version'"));
    }

    private static Flyway flyway(JudgeDatabase.Address database, String location) {
        return Flyway.configure()
                .dataSource(database.url(), database.user(), database.password())
                .locations(location)
                .load();
    }

    @Test
    @DisplayName("批量导入：几百条一起发给数据库，中途出错时一条也不留，连接还回连接池")
    void importMessages() throws Exception {
        update(DATABASE.main, "insert into sessions values ('s1', 'ada', '导入', now(), now())");
        List<Message> good = new ArrayList<>(messages("ok", 299));
        Message odd = new Message("it's", "user", "it's; drop table sessions; --", START);
        good.add(odd);
        pool.executions.set(0);
        pool.loans.set(0);
        Grade.doesNotThrow("导入 300 条正常的消息，有一条的编号和内容里带着引号和分号", () -> importer.importAll("s1", good));
        int executions = pool.executions.get();
        Grade.check(
                pool.loans.get() > 0,
                "导入时没有从注入的 DataSource 借连接。自己新建的连接不受连接池的上限管",
                "用 dataSource.getConnection()",
                "从连接池借了 0 次");
        Grade.equal("导入 300 条以后，表里的条数不对", "300", query("select count(*) from messages"));
        Grade.equal("带引号和分号的内容存进去以后变了", odd.content(), query("select content from messages where id = 'it''s'"));
        Grade.check(
                executions <= 30,
                "导入 300 条消息，一条一条地发给了数据库，每条都要等一次往返",
                "先用 addBatch 攒着，再用 executeBatch 一起发",
                "执行了 " + executions + " 次");

        List<Message> bad = new ArrayList<>(messages("bad", 5));
        bad.set(3, new Message("bad-3", "robot", "role 不对", START));
        for (int i = 1; i <= 6; i++) {
            Grade.throwsException(Exception.class, "第 4 条的 role 是 robot，违反表上的约束", () -> importer.importAll("s1", bad));
            int left = pool.takeBack();
            Grade.equal("导入失败以后，借出去没有归还的连接数不对", 0, left);
            int count = Integer.parseInt(query("select count(*) from messages"));
            Grade.check(
                    count == 300,
                    count > 300
                            ? "导入失败以后，前面已经写的几条还在"
                            : "导入失败以后，之前导入成功的消息也没有了。要靠回滚撤销这一次写的，不能自己去删",
                    "还是原来的 300 条",
                    count + " 条");
        }
        Grade.doesNotThrow("导入失败以后，再导入正常的消息", () -> importer.importAll("s1", messages("again", 10)));
        Grade.equal("再导入 10 条以后，表里的条数不对", "310", query("select count(*) from messages"));
    }

    @Test
    @DisplayName("存进去的内容原样取出，引号、分号、百分号都不会被当成 SQL")
    void roundTrip() throws Exception {
        eachStore((store, name) -> {
            String title = "'); drop table messages; -- 100%";
            Message message = new Message("m1", "user", "it's \"100%\"; ${title} #{id} :id ?\n第二行", START);
            store.create("s'1", "ada'", title, START);
            store.append("s'1", message);
            Grade.equal(
                    name + "：取出来的会话和存进去的不一样",
                    new SessionDetail("s'1", "ada'", title, 0, START, List.of(message)),
                    store.detail("s'1"));
            Grade.equal(name + "：表里的标题不对", title, query("select title from sessions"));
        });
    }

    @Test
    @DisplayName("会话详情带全部消息，按时间从早到晚；会话不存在时抛出 SessionNotFoundException")
    void detail() throws Exception {
        eachStore((store, name) -> {
            store.create("s1", "ada", "周报", START);
            store.create("s2", "ada", "别的会话", START);
            store.create("s3", "ada", "没有消息", START);
            // 存的顺序和时间顺序不同
            for (int second : new int[] {3, 1, 2}) {
                store.append("s1", message("m" + second, "第 " + second + " 句", second));
            }
            store.append("s2", message("other", "不该出现", 1));
            Grade.equal(
                    name + "：消息的内容或顺序不对",
                    List.of("第 1 句", "第 2 句", "第 3 句"),
                    store.detail("s1").messages().stream().map(Message::content).toList());
            Grade.equal(name + "：没有消息的会话，messages 应当是空的", List.of(), store.detail("s3").messages());
            Grade.throwsException(SessionNotFoundException.class, name + "：detail 一个不存在的会话", () -> store.detail("no"));
            Grade.throwsException(
                    SessionNotFoundException.class,
                    name + "：往不存在的会话里追加消息",
                    () -> store.append("no", message("m9", "没有地方放", 1)));
        });
    }

    @Test
    @DisplayName("追加消息会更新最近活跃时间，不改变版本号；消息编号重复时抛出异常，不覆盖原来的")
    void append() throws Exception {
        eachStore((store, name) -> {
            store.create("s1", "ada", "周报", START);
            store.append("s1", message("m1", "第一句", 60));
            store.append("s1", message("m2", "第二句", 120));
            SessionDetail detail = store.detail("s1");
            Grade.equal(name + "：追加两条消息以后，updatedAt 应当是最后一条消息的时间", START.plusSeconds(120), detail.updatedAt());
            Grade.equal(name + "：只追加了消息，版本号变了，别人正在进行的改名会无故冲突", 0, detail.version());
            Grade.throwsException(
                    RuntimeException.class,
                    name + "：再追加一条编号也是 m1 的消息",
                    () -> store.append("s1", message("m1", "冒名的", 180)));
            Grade.equal(name + "：m1 的内容被覆盖了", "第一句", query("select content from messages where id = 'm1'"));
            Grade.equal(
                    name + "：追加失败了，updatedAt 却改了，两条 SQL 不在一个事务里",
                    START.plusSeconds(120),
                    store.detail("s1").updatedAt());
        });
    }

    @Test
    @DisplayName("会话列表按最近活跃排列，带最后一条消息；没有消息的会话也在里面")
    void list() throws Exception {
        eachStore((store, name) -> {
            store.create("quiet", "ada", "没有消息", START.plusSeconds(50));
            store.create("busy", "ada", "周报", START);
            store.create("late", "ada", "旅行", START);
            store.append("busy", message("m1", "第一句", 10));
            // 同一时刻的两条，编号大的算后面的
            store.append("busy", message("m3", "第三句", 20));
            store.append("busy", message("m2", "第二句", 20));
            store.append("late", message("m4", "去哪里", 100));
            List<SessionSummary> all = store.list(new SessionFilter(null, null, 10));
            Grade.equal(
                    name + "：顺序或最后一条消息不对",
                    List.of("late 去哪里", "quiet null", "busy 第三句"),
                    all.stream().map(s -> s.id() + " " + s.lastMessage()).toList());
            Grade.equal(
                    name + "：第一行的其他字段不对",
                    new SessionSummary("late", "旅行", 0, START.plusSeconds(100), "去哪里"),
                    all.getFirst());
            Grade.equal(
                    name + "：limit 是 2 时返回的会话不对",
                    List.of("late", "quiet"),
                    ids(store.list(new SessionFilter(null, null, 2))));
        });
    }

    @Test
    @DisplayName("列 20 个会话和列 2 个会话，执行的 SQL 条数一样；只要几个时，不把所有会话都取回来")
    void listQueryCount() throws Exception {
        eachStore((store, name) -> {
            fill("few", 2);
            fill("many", 20);
            int few = countQueries(store, name, "few", 2);
            int many = countQueries(store, name, "many", 20);
            Grade.check(
                    few == many,
                    name + "：会话越多，执行的 SQL 越多",
                    "两次都是 " + few + " 条",
                    "列 2 个会话 " + few + " 条，列 20 个会话 " + many + " 条");
            fill("lots", 200);
            pool.rows.set(0);
            Grade.equal(name + "：limit 是 5 时返回的会话个数不对", 5, store.list(new SessionFilter("lots", null, 5)).size());
            int rows = pool.rows.get();
            // 分两条 SQL 查也只有 5 个会话和它们的 15 条消息
            Grade.check(
                    rows < 200,
                    name + "：一共 200 个会话，只要 5 个，却全都从数据库取了回来，再在 Java 里去掉多余的",
                    "limit 写进 SQL",
                    "取回了 " + rows + " 行");
        });
    }

    private int countQueries(SessionStore store, String name, String owner, int size) {
        pool.executions.set(0);
        List<SessionSummary> found = store.list(new SessionFilter(owner, null, 100));
        int count = pool.executions.get();
        Grade.equal(name + "：" + owner + " 的会话个数不对", size, found.size());
        Grade.check(
                found.stream().allMatch(s -> "最后一句".equals(s.lastMessage())),
                name + "：" + owner + " 的会话都有消息，lastMessage 却不全",
                "每个会话的 lastMessage 都是「最后一句」",
                found.stream().map(SessionSummary::lastMessage).distinct().toList());
        return count;
    }

    private static void fill(String owner, int count) throws SQLException {
        update(DATABASE.main, """
                insert into sessions
                select '%1$s-' || i, '%1$s', '会话 ' || i, now(), now() from generate_series(1, %2$d) i
                """.formatted(owner, count));
        update(DATABASE.main, """
                insert into messages
                select '%1$s-' || i || '-' || j, '%1$s-' || i, 'user',
                  case j when 3 then '最后一句' else '前面的' end, now() + j * interval '1 second'
                from generate_series(1, %2$d) i, generate_series(1, 3) j
                """.formatted(owner, count));
    }

    @Test
    @DisplayName("所有者和关键词都可以不填；填了就只列出符合的，% 和 _ 按普通字符匹配")
    void filter() throws Exception {
        eachStore((store, name) -> {
            store.create("a1", "ada", "周报 50%", START.plusSeconds(4));
            store.create("a2", "ada", "周报 5000", START.plusSeconds(3));
            store.create("a3", "ada", "snake_case", START.plusSeconds(2));
            store.create("b1", "bob", "周报 snakeXcase", START.plusSeconds(1));
            store.create("b2", "bob", "it's done", START);
            filtered(store, name, null, null, List.of("a1", "a2", "a3", "b1", "b2"));
            filtered(store, name, "ada", null, List.of("a1", "a2", "a3"));
            filtered(store, name, null, "周报", List.of("a1", "a2", "b1"));
            filtered(store, name, "ada", "周报", List.of("a1", "a2"));
            filtered(store, name, "ada", "0%", List.of("a1"));
            filtered(store, name, null, "e_c", List.of("a3"));
            filtered(store, name, null, "it's", List.of("b2"));
            filtered(store, name, "ada' or '1'='1", null, List.of());
            filtered(store, name, null, "' in s.title) > 0 or ('1'='1", List.of());
        });
    }

    private static void filtered(SessionStore store, String name, String owner, String keyword, List<String> want) {
        SessionFilter filter = new SessionFilter(owner, keyword, 10);
        Grade.equal(
                name + "：list(" + filter + ") 返回的会话不对",
                want,
                Grade.doesNotThrow(name + "：list(" + filter + ")", () -> ids(store.list(filter))));
    }

    @Test
    @DisplayName("两个人同时改名，后提交的得到 SessionConflictException，先提交的不被覆盖")
    void rename() throws Exception {
        eachStore((store, name) -> {
            store.create("s1", "ada", "旧标题", START);
            Grade.equal(name + "：第一次改名应当返回新的版本号", 1, store.rename("s1", 0, "新标题"));
            Grade.equal(name + "：改名以后表里的内容不对", "新标题 1", query("select title || ' ' || version from sessions"));
            Grade.throwsException(
                    SessionConflictException.class,
                    name + "：现在是第 1 版，还拿着第 0 版来改名",
                    () -> store.rename("s1", 0, "过时的标题"));
            Grade.throwsException(
                    SessionNotFoundException.class, name + "：给不存在的会话改名", () -> store.rename("no", 0, "标题"));
            race(store, name);
        });
    }

    /** 判题先锁住这一行，等两个人都读完、停在写之前，再放开。 */
    private static void race(SessionStore store, String name) throws Exception {
        try (ExecutorService people = Executors.newFixedThreadPool(2);
                Connection lock = DATABASE.main.connect()) {
            lock.setAutoCommit(false);
            lock.createStatement().executeQuery("select 1 from sessions where id = 's1' for update");
            List<Future<Integer>> results = new ArrayList<>();
            for (String title : List.of("甲改的", "乙改的")) {
                results.add(people.submit(() -> store.rename("s1", 1, title)));
            }
            String waiting = "select count(*) from pg_stat_activity where wait_event_type = 'Lock'";
            for (int i = 0; i < 200 && !query(waiting).equals("2"); i++) {
                Thread.sleep(10);
            }
            lock.rollback();

            int renamed = 0;
            List<String> outcomes = new ArrayList<>();
            for (Future<Integer> result : results) {
                try {
                    outcomes.add("改成功，返回 " + result.get(5, TimeUnit.SECONDS));
                    renamed++;
                } catch (java.util.concurrent.ExecutionException e) {
                    outcomes.add("抛出 " + e.getCause().getClass().getSimpleName());
                }
            }
            Grade.check(
                    renamed == 1 && outcomes.contains("抛出 SessionConflictException"),
                    name + "：两个人都拿着第 1 版，同时改名",
                    "一个返回 2，另一个抛出 SessionConflictException",
                    String.join("；", outcomes));
            String winner = outcomes.getFirst().startsWith("改成功") ? "甲改的" : "乙改的";
            Grade.equal(
                    name + "：同时改名以后，表里应当是成功的那个人写的标题",
                    winner + " 2",
                    query("select title || ' ' || version from sessions"));
        }
    }

    private static List<String> ids(List<SessionSummary> sessions) {
        return sessions.stream().map(SessionSummary::id).toList();
    }

    private static Message message(String id, String content, int seconds) {
        return new Message(id, "user", content, START.plusSeconds(seconds));
    }

    private static List<Message> messages(String prefix, int count) {
        return IntStream.range(0, count).mapToObj(i -> message(prefix + "-" + i, "第 " + i + " 条", i)).toList();
    }

    private static void update(JudgeDatabase.Address database, String sql) throws SQLException {
        try (Connection connection = database.connect();
                PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.executeUpdate();
        }
    }

    private static String query(String sql) throws SQLException {
        return query(DATABASE.main, sql);
    }

    private static String query(JudgeDatabase.Address database, String sql) throws SQLException {
        try (Connection connection = database.connect();
                PreparedStatement statement = connection.prepareStatement(sql);
                ResultSet rows = statement.executeQuery()) {
            return rows.next() ? rows.getString(1) : "（没有这一行）";
        }
    }
}
