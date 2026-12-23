package com.mll.notify;

import com.mll.notify.DeadLetters.DeadLetter;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import java.util.stream.IntStream;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.connection.RedisStreamCommands.XClaimOptions;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.connection.stream.PendingMessage;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.connection.stream.RecordId;
import org.springframework.data.redis.connection.stream.StreamOffset;
import org.springframework.data.redis.connection.stream.StreamReadOptions;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@SpringBootTest(
        classes = NotifyApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE,
        properties = {
            "logging.level.root=off",
            "notify.workers=false",
            "notify.consumer=接手的实例",
            "notify.partitions=4",
            "notify.claim-after=30s",
            "notify.max-attempts=3",
            "notify.retry-delay=300ms",
            "notify.relay-batch=3",
            // 判题会让一条命令停一会儿，不要先超时
            "spring.data.redis.timeout=10s"
        })
class GradeTest {
    private static final Duration LONG_AGO = Duration.ofHours(1);
    /** 这个进程里的应用经过它连 Redis，判题自己和别的实例直接连。 */
    private static final JudgeGate GATE = gate();

    @DynamicPropertySource
    static void address(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> JudgeServices.JDBC_URL);
        registry.add("spring.datasource.username", () -> JudgeServices.DB_USER);
        registry.add("spring.datasource.password", () -> JudgeServices.DB_PASSWORD);
        registry.add("spring.data.redis.url", GATE::url);
    }

    @Autowired
    private RunService runs;

    @Autowired
    private OutboxRelay relay;

    @Autowired
    private NotificationHandler handler;

    @Autowired
    private NotificationConsumer consumer;

    @Autowired
    private DeadLetters deadLetters;

    @Autowired
    private Partitions partitions;

    @Autowired
    private StringRedisTemplate redis;

    private StreamOperations<String, String, String> streams;

    /** 另一个实例：自己的容器，自己的连接，只有数据库和 Redis 是共用的。 */
    private static final class Other {
        static final ApplicationContext APP = new SpringApplicationBuilder(NotifyApplication.class)
                .web(WebApplicationType.NONE)
                .run(
                        "--spring.datasource.url=" + JudgeServices.JDBC_URL,
                        "--spring.datasource.username=" + JudgeServices.DB_USER,
                        "--spring.datasource.password=" + JudgeServices.DB_PASSWORD,
                        "--spring.datasource.hikari.maximum-pool-size=4",
                        "--spring.data.redis.url=" + JudgeServices.REDIS_URL,
                        "--spring.flyway.enabled=false",
                        "--logging.level.root=off",
                        "--notify.workers=false",
                        "--notify.consumer=另一个实例",
                        "--notify.partitions=4",
                        "--notify.claim-after=30s");
    }

    /** poll 最近一次抛出的异常，接在说明后面。 */
    private volatile String thrown = "";

    @BeforeEach
    void clean() throws SQLException {
        streams = redis.opsForStream();
        redis.delete(allStreams());
        for (String stream : partitions.all()) group(stream);
        update("truncate runs, outbox, processed_events, notifications, inboxes");
        // 没有这个索引，漏写 order by 才会按存放的位置返回
        update("drop index if exists outbox_unsent");
        // 几种出错的情形由触发器制造：发件箱写不进去；头两次失败；一直失败
        update("""
                create table if not exists judge_state (broken boolean not null);
                delete from judge_state;
                insert into judge_state values (true);
                drop sequence if exists judge_flaky, judge_flaky_1, judge_flaky_2, judge_flaky_3, judge_broken;
                create sequence judge_flaky;
                -- 三次处理各在什么时刻。序列不跟着事务回滚，失败的那两次也记得住
                create sequence judge_flaky_1;
                create sequence judge_flaky_2;
                create sequence judge_flaky_3;
                create sequence judge_broken;
                create or replace function judge_fault() returns trigger language plpgsql as $$
                declare
                  attempt bigint;
                begin
                  if new.user_id = 'no-outbox' and tg_table_name = 'outbox' then
                    raise exception '发件箱写不进去';
                  elsif new.user_id = 'flaky' then
                    attempt := nextval('judge_flaky');
                    if attempt <= 3 then
                      perform setval(('judge_flaky_' || attempt)::regclass,
                        (extract(epoch from clock_timestamp()) * 1000)::bigint);
                    end if;
                    if attempt <= 2 then
                      raise exception '数据库抖了一下';
                    end if;
                  elsif new.user_id = 'broken' and nextval('judge_broken') > 0
                      and (select broken from judge_state) then
                    raise exception '这个用户的数据坏了';
                  end if;
                  return new;
                end $$;
                create or replace trigger judge_outbox before insert on outbox
                  for each row execute function judge_fault();
                create or replace trigger judge_notifications before insert on notifications
                  for each row execute function judge_fault();
                """);
    }

    private List<String> allStreams() {
        List<String> all = new ArrayList<>(partitions.all());
        all.add(Partitions.DEAD);
        return all;
    }

    private void group(String stream) {
        streams.createGroup(stream, ReadOffset.from("0"), Partitions.GROUP);
    }

    // ---- 第 1 步：发件箱 ----

    @Test
    @DisplayName("运行的状态和要发的事件一起提交，事件写不进去时状态也不变")
    void outbox() throws Exception {
        update("insert into runs values ('r1', 's1', 'ada'), ('r2', 's2', 'no-outbox')");
        Grade.doesNotThrow("结束运行 r1", () -> runs.finish("r1", "succeeded", "周报写好了"));
        Grade.equal("运行 r1 的状态不对", "succeeded", query("select status from runs where id = 'r1'"));
        Grade.equal(
                "发件箱里应当有一条还没发的事件",
                "s1 ada run.succeeded 周报写好了",
                query("""
                        select string_agg(concat_ws(' ', session_id, user_id, type, detail), '；')
                        from outbox where sent_at is null
                        """));
        Grade.equal("finish 只写数据库，还没有转发，Redis 里不该有消息", 0L, totalMessages());

        Grade.throwsException(RuntimeException.class, "发件箱写不进去时结束运行 r2", () -> runs.finish("r2", "failed", "超时"));
        Grade.equal(
                "发件箱没有写进去，运行的状态却改了，这个用户永远收不到通知",
                "running",
                query("select status from runs where id = 'r2'"));

        Grade.throwsException(
                IllegalStateException.class, "再结束一次已经结束的运行 r1", () -> runs.finish("r1", "failed", "又来一次"));
        Grade.equal("重复结束不该再产生事件，发件箱里的条数不对", "1", query("select count(*) from outbox"));
    }

    @Test
    @DisplayName("按写入顺序转发到会话的分区，Redis 出错时留在发件箱，恢复后按原来的顺序补发")
    void relay() throws Exception {
        String a = session(0);
        String b = session(1);
        String c = session(2);
        put(event("a1", a), event("b1", b), event("a2", a), event("a3", a));
        relayAll();
        Grade.equal("会话 " + a + " 的分区里，事件不对", List.of("a1", "a2", "a3"), idsIn(partitions.streamOf(a)));
        Grade.equal("会话 " + b + " 的分区里，事件不对", List.of("b1"), idsIn(partitions.streamOf(b)));
        Grade.equal(
                "发出去的字段和发件箱里的不一样",
                event("b1", b).toFields(),
                streams.range(partitions.streamOf(b), Range.unbounded()).getFirst().getValue());
        relayAll();
        Grade.equal("已经发过的事件又发了一遍，会话 " + a + " 的分区里", 3, idsIn(partitions.streamOf(a)).size());

        // 让其中一个流写不进去：把它换成别的类型
        String broken = partitions.streamOf(c);
        redis.delete(broken);
        redis.opsForValue().set(broken, "写不进来");
        put(event("a4", a), event("c1", c), event("a5", a), event("c2", c));
        for (int i = 0; i < 3; i++) quietly(relay::relay);
        redis.delete(broken);
        group(broken);
        relayAll();
        Grade.equal("Redis 出错又恢复以后，出错期间的事件少了或顺序不对", List.of("c1", "c2"), firstOccurrences(broken));
        Grade.equal(
                "Redis 出错又恢复以后，会话 " + a + " 的事件少了或顺序不对",
                List.of("a1", "a2", "a3", "a4", "a5"),
                firstOccurrences(partitions.streamOf(a)));
        Grade.equal("还有事件没有标记成已发", "0", query("select count(*) from outbox where sent_at is null"));

        // 改过的行会换一个位置存放，这时存放的顺序是 b3、b4、b2
        put(event("b2", b), event("b3", b), event("b4", b));
        update("update outbox set detail = detail where event_id = 'b2'");
        relayAll();
        Grade.equal(
                "表里存放的顺序和写入的顺序不一样时，会话 " + b + " 的事件少了或顺序不对",
                List.of("b1", "b2", "b3", "b4"),
                firstOccurrences(partitions.streamOf(b)));

        // 一批三条，只有中间那条发送时报错，而且只报一次
        String d = session(3);
        put(event("d1", d), event("d2", d), event("d3", d));
        GATE.failNextAdd("d2");
        quietly(relay::relay);
        GATE.failNextAdd(null);
        relayAll();
        Grade.equal(
                "发送 d2 时 Redis 报了一次错，恢复以后，会话 " + d + " 的事件少了或顺序不对",
                List.of("d1", "d2", "d3"),
                firstOccurrences(partitions.streamOf(d)));
    }

    @Test
    @DisplayName("两个转发器同时工作时，同一个会话的事件仍按写入的顺序发出")
    void twoRelays() throws Exception {
        String session = session(0);
        String stream = partitions.streamOf(session);
        put(event("e1", session), event("e2", session), event("e3", session), event("e4", session));
        CompletableFuture<Void> second;
        // 判题扮演另一个转发器：取走了前两条，还没来得及发
        try (Connection other = connect()) {
            other.setAutoCommit(false);
            other.createStatement()
                    .executeQuery("select 1 from outbox where event_id in ('e1', 'e2') for update");
            second = CompletableFuture.runAsync(this::relayAll);
            // 要么停下来等前两条，要么已经做完了
            waitFor(Duration.ofSeconds(8), () -> second.isDone() || !lockWaiters().isEmpty());
            if (second.isCompletedExceptionally()) throw rethrow(second.exceptionNow());
            List<String> sent = idsIn(stream);
            Grade.check(
                    sent.isEmpty() || sent.getFirst().equals("e1"),
                    "另一个转发器拿着 e1、e2 还没有发，这个转发器先把后面的发出去了",
                    "e1 发出去之前，不发后面的",
                    sent);
            other.rollback();
        }
        Grade.within(Duration.ofSeconds(4), "另一个转发器放手以后，relay 没有返回", () -> second.get());
        relayAll();
        Grade.equal("分区里的顺序不对", List.of("e1", "e2", "e3", "e4"), firstOccurrences(stream));
    }

    // ---- 第 2 步：消费者 ----

    @Test
    @DisplayName("同一个事件不管投递几次、几个消费者同时处理，都只写一条通知，未读数只加一")
    void duplicate() throws Exception {
        String session = session(0);
        update("insert into inboxes values ('ada', 5)");
        NotifyEvent event = event("e1", session);
        List<CompletableFuture<Void>> all = new ArrayList<>();
        try (Connection lock = connect()) {
            // 锁住未读数，让几个消费者都走到事务里面
            lock.setAutoCommit(false);
            lock.createStatement().executeQuery("select 1 from inboxes for update");
            // 两个实例一起处理，只在一个进程里有效的去重挡不住
            NotificationHandler other = Other.APP.getBean(NotificationHandler.class);
            for (NotificationHandler one : List.of(handler, other, handler, other, handler)) {
                all.add(CompletableFuture.runAsync(() -> quietly(() -> one.handle(event))));
            }
            waitFor(
                    Duration.ofSeconds(3),
                    () -> lockWaiters().size() >= 5 || all.stream().allMatch(CompletableFuture::isDone));
            lock.rollback();
        }
        for (CompletableFuture<Void> one : all) {
            Grade.within(Duration.ofSeconds(5), "handle 没有返回", () -> one.get());
        }
        Grade.doesNotThrow("第 6 次处理同一个事件", () -> handler.handle(event));
        Grade.equal("同一个事件处理了 6 次，通知的条数不对", "1", notified("e1"));
        Grade.equal("同一个事件处理了 6 次，未读数从 5 开始应当只加一", "6", unread("ada"));
        Grade.equal(
                "通知的内容不对",
                "ada " + session + " 运行完成：e1",
                query("select concat_ws(' ', user_id, session_id, content) from notifications"));
    }

    @Test
    @DisplayName("处理到一半或还没确认时进程被杀，重启后不丢也不重复")
    void crash() throws Exception {
        // 先在这个进程里试一条，连正常情形都不行就不用往下走了
        send(event("try", session(3)));
        Grade.doesNotThrow("消费一条正常的消息", () -> consumer.poll(3));
        Grade.equal("消费了一条正常的消息，通知的条数不对", "1", notified("try"));
        Grade.equal("处理成功以后没有确认", 0L, pendingIn(partitions.name(3)));

        update("insert into inboxes values ('bob', 0)");
        NotifyEvent middle = new NotifyEvent("middle", session(1), "bob", "run.succeeded", "middle");
        NotifyEvent ack = new NotifyEvent("ack", session(2), "cleo", "run.succeeded", "ack");
        // 三个停靠点都由判题控制：前两个是数据库里的锁，最后一个是代理扣下的确认
        try (JudgeGate gate = new JudgeGate(JudgeServices.REDIS_URL);
                Connection first = connect();
                Connection second = connect()) {
            gate.holdAck(partitions.name(2));
            first.setAutoCommit(false);
            first.createStatement().executeUpdate("insert into processed_events (event_id) values ('record')");
            second.setAutoCommit(false);
            second.createStatement().executeQuery("select 1 from inboxes where user_id = 'bob' for update");
            int recording = backendOf(first);
            int writing = backendOf(second);
            // 几个分区共用一条 Redis 连接，扣下确认以后整条都不通，所以它排最后
            killAtStops(
                    gate,
                    List.of(
                            new Stop(event("record", session(0)), () -> !blockedBy(recording).isEmpty()),
                            new Stop(middle, () -> !blockedBy(writing).isEmpty()),
                            new Stop(ack, () -> gate.held.getCount() == 0)),
                    () -> {
                        // 进程没了，它在数据库里没提交的事务也作废
                        for (int holder : List.of(recording, writing)) {
                            for (String backend : blockedBy(holder)) {
                                query("select pg_terminate_backend(" + backend + ")");
                            }
                            waitFor(Duration.ofSeconds(3), () -> blockedBy(holder).isEmpty());
                        }
                    });
        }

        for (String stream : partitions.all()) age(stream, 1);
        pump(Duration.ofSeconds(5), () -> partitions.all().stream().allMatch(stream -> pendingIn(stream) == 0));
        notifiedOnce("record", "领到了消息、正要记下「处理过」");
        notifiedOnce("middle", "通知写到一半、还没有提交");
        Grade.equal("进程停在「通知写到一半、还没有提交」时被杀，重启后未读数不对", "1", unread("bob"));
        notifiedOnce("ack", "通知写完了、正要确认");
        Grade.equal("进程停在「通知写完了、正要确认」时被杀，重启后未读数不对", "1", unread("cleo"));
        for (String stream : partitions.all()) {
            Grade.equal("重启后全部处理完了，" + stream + " 里没确认的条数不对", 0L, pendingIn(stream));
        }
    }

    /** 让消费者进程停在一个地方：event 交给它，reached 表示已经停在那里了。 */
    private record Stop(NotifyEvent event, BooleanSupplier reached) {}

    /**
     * 起一个进程运行消费者，一条一条交给它，每条都等它停住，最后按进程号杀掉。
     * 有的写法同一时间只处理一条，停住以后别的分区也不动了，就先杀掉，换一个进程接着来。
     */
    private void killAtStops(JudgeGate gate, List<Stop> stops, Runnable afterKill) throws Exception {
        send(stops.getFirst().event());
        for (int next = 0; next < stops.size(); ) {
            int started = next;
            Path log = Files.createTempFile("mll-consumer-", ".log");
            CountDownLatch polling = gate.nextPolling();
            Process process = startConsumer(gate.url(), log);
            try {
                // 启动要多久看电脑忙不忙，不算进后面的限时
                waitFor(Duration.ofSeconds(25), () -> !process.isAlive() || polling.getCount() == 0);
                if (process.isAlive() && polling.getCount() > 0) {
                    throw Grade.failure(
                            "单独起一个进程运行消费者，25 秒里没有开始看分区里的消息。电脑很忙时等一会儿再判一次",
                            "启动以后每个分区有一个线程反复调用 poll",
                            Files.readString(log).strip());
                }
                while (next < stops.size()) {
                    Stop stop = stops.get(next);
                    BooleanSupplier done = () -> stop.reached().getAsBoolean() || finished(stop.event());
                    Duration limit = Duration.ofSeconds(next == started ? 8 : 3);
                    waitFor(limit, () -> !process.isAlive() || done.getAsBoolean());
                    if (!process.isAlive()) throw exited(Files.readString(log).strip());
                    if (!done.getAsBoolean()) break;
                    next++;
                    if (next < stops.size()) send(stops.get(next).event());
                }
                if (next == started) {
                    throw Grade.failure(
                            "单独起一个进程运行消费者，8 秒里没有处理到事件 " + stops.get(next).event().id(),
                            "启动以后领到这条消息，开始处理",
                            Files.readString(log).strip());
                }
            } finally {
                process.destroyForcibly().waitFor();
                Files.deleteIfExists(log);
                afterKill.run();
            }
            // 没停成的那条可能已经被它领走了，让下一个进程能接手
            if (next < stops.size()) age(partitions.streamOf(stops.get(next).event().sessionId()), 1);
        }
    }

    private static AssertionError exited(String output) {
        if (!output.contains("OutOfMemoryError")) {
            return Grade.failure("单独起一个进程运行消费者，它自己退出了", "进程一直运行，直到被杀", output);
        }
        return Grade.failure(
                "单独起一个进程运行消费者，它把内存用完了，堆上限是 256 MB。看看有没有停不下来的循环，一直在往集合里加东西",
                "占用的内存有上限，不随运行时间一直增长",
                output.lines().filter(line -> line.contains("OutOfMemoryError")).findFirst().orElse(output));
    }

    /** 没有停，已经处理完并且确认了。 */
    private boolean finished(NotifyEvent event) {
        String stream = partitions.streamOf(event.sessionId());
        return !notified(event.id()).equals("0") && pendingIn(stream) == 0;
    }

    private void notifiedOnce(String event, String where) {
        String count = notified(event);
        Grade.check(
                count.equals("1"),
                "进程停在「" + where + "」时被杀，重启后" + (count.equals("0") ? "这条通知丢了" : "又通知了一遍") + thrown,
                "1 条通知",
                count + " 条通知");
    }

    @Test
    @DisplayName("同一个会话里前一条还没做完时，后一条不会先处理，别的分区不受影响")
    void order() throws Exception {
        String session = session(0);
        String stream = partitions.streamOf(session);
        send(event("e1", session));
        send(event("e2", session));
        send(event("other", session(1)));
        // 判题扮演另一个消费者：领走了 e1，正在处理
        streams.read(
                Consumer.from(Partitions.GROUP, "别的实例"),
                StreamReadOptions.empty().count(1),
                StreamOffset.create(stream, ReadOffset.lastConsumed()));
        for (int i = 0; i < 5; i++) pollAll();
        Grade.equal("别的分区里的消息没有处理" + thrown, "1", notified("other"));
        Grade.equal("另一个消费者正在处理 e1，这时先处理了后面的 e2" + thrown, "0", notified("e2"));
        Grade.equal("e1 刚被另一个消费者领走，还不到 30 秒，就抢过来处理了", "0", notified("e1"));

        age(stream, 1);
        pump(Duration.ofSeconds(3), () -> notified("e2").equals("1"));
        Grade.equal("那个消费者不在了，认领以后的处理顺序不对" + thrown, "e1、e2", sequenceOf(session));
        orderAcrossInstances();
    }

    /** 两个实例同时来取：一个看过没有未确认的、正要领，另一个先把第一条领走了。 */
    private void orderAcrossInstances() throws Exception {
        String session = session(2);
        update("insert into inboxes values ('dora', 0)");
        send(new NotifyEvent("x1", session, "dora", "run.succeeded", "x1"));
        send(event("x2", session));
        NotificationConsumer other = Other.APP.getBean(NotificationConsumer.class);
        JudgeGate.Pause pause = GATE.pauseNextRead(partitions.name(2));
        String early;
        CompletableFuture<Void> late;
        CompletableFuture<Void> winner;
        try (Connection lock = connect()) {
            // 锁住 dora 的未读数，谁处理 x1 谁就停在写到一半的地方
            lock.setAutoCommit(false);
            lock.createStatement().executeQuery("select 1 from inboxes where user_id = 'dora' for update");
            int holder = backendOf(lock);
            late = CompletableFuture.runAsync(() -> quietly(() -> consumer.poll(2)));
            waitFor(Duration.ofSeconds(3), () -> pause.reached.getCount() == 0 || late.isDone());
            winner = CompletableFuture.runAsync(() -> quietly(() -> other.poll(2)));
            waitFor(Duration.ofSeconds(3), () -> winner.isDone() || !blockedBy(holder).isEmpty());
            pause.release();
            waitFor(Duration.ofSeconds(3), () -> late.isDone() || winner.isDone());
            early = notified("x2");
            lock.rollback();
        } finally {
            pause.release();
        }
        for (CompletableFuture<Void> one : List.of(late, winner)) {
            Grade.within(Duration.ofSeconds(5), "poll 没有返回", () -> one.get());
        }
        Grade.check(
                early.equals("0"),
                "两个实例同时来取，一个领走了 x1 还没做完，另一个先处理了后面的 x2",
                "x1 做完之前不处理 x2。判断和领取要在一步里完成",
                "x1 还没有通知，x2 已经通知了");
        pump(Duration.ofSeconds(3), () -> notified("x2").equals("1"));
        Grade.equal("两个实例同时来取，处理的顺序不对" + thrown, "x1、x2", sequenceOf(session));
    }

    // ---- 第 3 步：重试和死信 ----

    @Test
    @DisplayName("处理失败的消息隔一会儿再试，间隔加倍，成功之前后面的消息等着")
    void retry() throws Exception {
        String session = session(0);
        send(new NotifyEvent("e1", session, "flaky", "run.succeeded", "头两次失败"));
        send(event("e2", session));
        AtomicBoolean stop = new AtomicBoolean();
        CompletableFuture<Void> polling = CompletableFuture.runAsync(() -> {
            while (!stop.get()) {
                pollAll();
                sleep(5);
            }
        });
        waitFor(
                Duration.ofSeconds(5),
                () -> polling.isDone() || notified("e2").equals("1") && notified("e1").equals("1"));
        stop.set(true);
        try {
            polling.get();
        } catch (ExecutionException e) {
            throw rethrow(e.getCause());
        }
        long handled = attempts("judge_flaky");
        Grade.check(handled >= 2, "第一次失败以后，5 秒里没有再试" + thrown, "300 毫秒后处理第二次", "只处理了 " + handled + " 次");
        Grade.equal("头两次失败、第三次成功，处理的顺序不对" + thrown, "e1、e2", sequenceOf(session));
        Grade.equal("头两次失败、第三次成功，处理的次数不对", 3L, handled);
        long first = attempts("judge_flaky_2") - attempts("judge_flaky_1");
        long second = attempts("judge_flaky_3") - attempts("judge_flaky_2");
        Grade.check(
                first >= 280 && second >= 560,
                "两次重试之前等的时间不对",
                "第一次等 300 毫秒，第二次等 600 毫秒",
                "第一次等了 " + first + " 毫秒，第二次等了 " + second + " 毫秒");
        Grade.equal("后来成功了，不该留在死信里", 0, deadLetters.list().size());
    }

    @Test
    @DisplayName("处理了 3 次还不行的消息进死信，写明原因，后面的消息继续处理")
    void poison() throws Exception {
        Map<String, String> incomplete = new HashMap<>(event("missing", session(1)).toFields());
        incomplete.remove("userId");
        send(new NotifyEvent("unknown", session(0), "ada", "run.exploded", "没有这种类型"));
        streams.add(partitions.name(1), incomplete);
        send(new NotifyEvent("broken", session(2), "broken", "run.succeeded", "数据库一直报错"));
        send(event("killer", session(3)));
        for (int i = 0; i < 4; i++) send(event("next" + i, session(i)));
        // 最后一种：每次处理都让进程退出，已经领走 3 次了
        String last = partitions.name(3);
        streams.read(
                Consumer.from(Partitions.GROUP, "退出了的实例"),
                StreamReadOptions.empty().count(1),
                StreamOffset.create(last, ReadOffset.lastConsumed()));
        age(last, 3);

        pump(Duration.ofSeconds(5), () -> IntStream.range(0, 4).allMatch(i -> notified("next" + i).equals("1")));
        Map<String, String> bad = new HashMap<>();
        bad.put("unknown", "类型不认识的消息");
        bad.put("missing", "缺字段的消息");
        bad.put("broken", "写数据库一直报错的消息");
        bad.put("killer", "领走 3 次、每次进程都退出的消息");
        List<DeadLetter> dead = deadLetters.list();
        List<String> ids = dead.stream().map(letter -> letter.fields().get("id")).toList();
        for (int i = 0; i < 4; i++) {
            String id = List.of("unknown", "missing", "broken", "killer").get(i);
            Grade.equal(bad.get(id) + "后面那一条，5 秒里没有处理到" + thrown, "1", notified("next" + i));
            Grade.equal(bad.get(id) + "在死信里的条数不对", 1L, ids.stream().filter(id::equals).count());
            Grade.equal(bad.get(id) + "不该产生通知", "0", notified(id));
        }
        Grade.equal("一直失败的消息，处理的次数不对", 3L, attempts("judge_broken"));
        for (DeadLetter letter : dead) {
            String id = letter.fields().get("id");
            Grade.check(
                    letter.reason() != null && !letter.reason().isBlank(),
                    bad.get(id) + "进了死信，没有写原因",
                    "reason 说明为什么失败",
                    letter.reason());
            Grade.equal(
                    bad.get(id) + "，死信里记的来源不对",
                    partitions.streamOf(letter.fields().get("sessionId")),
                    letter.stream());
            Grade.equal(bad.get(id) + "，死信里记的处理次数不对", 3L, letter.attempts());
        }
        Grade.equal("死信里保留的字段和原来的不一样", incomplete, letter(dead, "missing").fields());
        for (String stream : partitions.all()) {
            Grade.equal("消息已经进了死信，" + stream + " 里没确认的条数不对", 0L, pendingIn(stream));
        }
    }

    @Test
    @DisplayName("死信重放时放回原来的分区，带着原来的事件编号，重复重放也只通知一次")
    void replay() throws Exception {
        String session = session(0);
        String stream = partitions.streamOf(session);
        NotifyEvent event = new NotifyEvent("e1", session, "broken", "run.succeeded", "修好以后重放");
        send(event);
        pump(Duration.ofSeconds(5), () -> !deadLetters.list().isEmpty());
        Grade.equal("一直失败的消息应当在死信里" + thrown, 1, deadLetters.list().size());
        String id = deadLetters.list().getFirst().id();
        update("update judge_state set broken = false");

        // 放回去的时候出错，死信要还在
        GATE.failNextAdd("e1");
        quietly(() -> deadLetters.replay(id));
        GATE.failNextAdd(null);
        boolean kept = !deadLetters.list().isEmpty();
        Grade.check(
                kept || idsIn(stream).size() == 2,
                "重放死信，放回分区时 Redis 报了一次错，这条消息就没了",
                "死信里还有它，可以再重放一次",
                "死信里没有了，" + stream + " 里也没有新放回去的");

        if (kept) {
            Grade.equal(
                    "重放一条存在的死信，返回值不对", true, Grade.doesNotThrow("重放死信", () -> deadLetters.replay(id)));
        }
        Grade.equal("重放以后，死信里剩的条数不对", 0, deadLetters.list().size());
        Grade.equal(
                "重放出去的字段和原来的不一样",
                event.toFields(),
                streams.range(stream, Range.unbounded()).getLast().getValue());
        pump(Duration.ofSeconds(3), () -> notified("e1").equals("1"));
        Grade.equal("重放以后，通知的条数不对" + thrown, "1", notified("e1"));
        Grade.equal("再重放一次同一条，返回值不对", false, deadLetters.replay(id));

        // 放回去以后、删掉死信之前进程退出，会再放一次
        send(event);
        pump(Duration.ofSeconds(3), () -> pendingIn(stream) == 0 && lastDelivered(stream));
        Grade.equal("同一条死信重放了两次，通知的条数不对", "1", notified("e1"));
        Grade.equal("同一条死信重放了两次，未读数不对", "1", unread("broken"));
    }

    // ---- 工具 ----

    private static DeadLetter letter(List<DeadLetter> all, String id) {
        return all.stream().filter(one -> id.equals(one.fields().get("id"))).findFirst().orElseThrow();
    }

    /** 找一个归这个分区的会话编号。 */
    private String session(int partition) {
        return IntStream.range(0, 1000)
                .mapToObj(i -> "s" + partition + "-" + i)
                .filter(id -> partitions.streamOf(id).equals(partitions.name(partition)))
                .findFirst()
                .orElseThrow();
    }

    private static NotifyEvent event(String id, String session) {
        return new NotifyEvent(id, session, "ada", "run.succeeded", id);
    }

    private static void put(NotifyEvent... events) throws SQLException {
        for (NotifyEvent e : events) {
            update("insert into outbox (event_id, session_id, user_id, type, detail) values ('%s', '%s', '%s', '%s', '%s')"
                    .formatted(e.id(), e.sessionId(), e.userId(), e.type(), e.detail()));
        }
    }

    private void send(NotifyEvent event) {
        streams.add(partitions.streamOf(event.sessionId()), event.toFields());
    }

    private void relayAll() {
        for (int i = 0; i < 20; i++) {
            if (Grade.doesNotThrow("转发一批事件", () -> relay.relay()) == 0) return;
        }
        throw Grade.failure("relay 一直说还有事件要发", "全部发完以后返回 0", "调用了 20 次，每次都不是 0");
    }

    private void pollAll() {
        for (int i = 0; i < 4; i++) {
            int partition = i;
            try {
                consumer.poll(partition);
            } catch (Exception e) {
                // 还没有写完，不用再等
                if (String.valueOf(e.getMessage()).startsWith("TODO")) {
                    Grade.doesNotThrow("用 poll 处理一条消息", (Grade.Action) () -> {
                        throw e;
                    });
                }
                // 抛不抛出来都行，看最后的结果；结果不对时再说明抛过什么
                String text = String.valueOf(NestedExceptionUtils.getMostSpecificCause(e).getMessage());
                thrown = "。poll 抛出过 " + e.getClass().getSimpleName() + "：" + text.lines().findFirst().orElse("");
            }
        }
    }

    /** 不停地轮流消费四个分区，直到 done。 */
    private void pump(Duration limit, BooleanSupplier done) {
        waitFor(limit, () -> {
            pollAll();
            return done.getAsBoolean();
        });
    }

    private static void waitFor(Duration limit, BooleanSupplier done) {
        long end = System.nanoTime() + limit.toNanos();
        while (!done.getAsBoolean() && System.nanoTime() < end) sleep(5);
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }

    /** 假装已经领走很久、领过 count 次。 */
    private void age(String stream, long count) {
        for (PendingMessage message : streams.pending(stream, Partitions.GROUP, Range.unbounded(), 10)) {
            RecordId id = message.getId();
            streams.claim(
                    stream,
                    Partitions.GROUP,
                    "退出了的实例",
                    XClaimOptions.minIdle(Duration.ZERO).ids(id).idle(LONG_AGO).retryCount(count));
        }
    }

    private long pendingIn(String stream) {
        return streams.pending(stream, Partitions.GROUP).getTotalPendingMessages();
    }

    private boolean lastDelivered(String stream) {
        return streams.groups(stream).get(0).lastDeliveredId()
                .equals(streams.range(stream, Range.unbounded()).getLast().getId().getValue());
    }

    private long totalMessages() {
        return partitions.all().stream().mapToLong(streams::size).sum();
    }

    private List<String> idsIn(String stream) {
        return streams.range(stream, Range.unbounded()).stream()
                .map(MapRecord::getValue)
                .map(fields -> fields.get("id"))
                .toList();
    }

    /** 允许重复，只看每个事件第一次出现的先后。 */
    private List<String> firstOccurrences(String stream) {
        return List.copyOf(new LinkedHashSet<>(idsIn(stream)));
    }

    private static JudgeGate gate() {
        try {
            return new JudgeGate(JudgeServices.REDIS_URL);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Process startConsumer(String redisUrl, Path log) throws IOException {
        ProcessBuilder builder = new ProcessBuilder(
                Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                "-Xmx256m",
                "-XX:MaxMetaspaceSize=256m",
                "-XX:+ExitOnOutOfMemoryError",
                "-XX:TieredStopAtLevel=1",
                "-cp",
                System.getProperty("java.class.path"),
                NotifyApplication.class.getName());
        builder.environment().putAll(Map.of(
                "SPRING_DATASOURCE_URL", JudgeServices.JDBC_URL,
                "SPRING_DATASOURCE_USERNAME", JudgeServices.DB_USER,
                "SPRING_DATASOURCE_PASSWORD", JudgeServices.DB_PASSWORD,
                "SPRING_DATA_REDIS_URL", redisUrl,
                "SPRING_FLYWAY_ENABLED", "false",
                "NOTIFY_WORKERS", "true",
                "NOTIFY_PARTITIONS", "4",
                "NOTIFY_CLAIM_AFTER", "30s",
                "NOTIFY_CONSUMER", "被杀的实例",
                "LOGGING_LEVEL_ROOT", "error"));
        Process process = builder.redirectErrorStream(true)
                .redirectOutput(new File(log.toString()))
                .start();
        Runtime.getRuntime().addShutdownHook(new Thread(process::destroyForcibly));
        return process;
    }

    private static List<String> lockWaiters() {
        String pids = query("""
                select string_agg(pid::text, ',') from pg_stat_activity
                where wait_event_type = 'Lock' and datname = current_database()
                """);
        return pids == null ? List.of() : List.of(pids.split(","));
    }

    private static int backendOf(Connection connection) throws SQLException {
        try (var statement = connection.createStatement();
                ResultSet rows = statement.executeQuery("select pg_backend_pid()")) {
            rows.next();
            return rows.getInt(1);
        }
    }

    /** 正在等这个连接放手的那些连接。 */
    private static List<String> blockedBy(int holder) {
        String pids = query("""
                select string_agg(pid::text, ',') from pg_stat_activity
                where datname = current_database() and %d = any(pg_blocking_pids(pid))
                """.formatted(holder));
        return pids == null ? List.of() : List.of(pids.split(","));
    }

    private static long attempts(String sequence) {
        return Long.parseLong(query("select case when is_called then last_value else 0 end from " + sequence));
    }

    private static String notified(String event) {
        return query("select count(*) from notifications where event_id = '" + event + "'");
    }

    private static String unread(String user) {
        return query("select unread from inboxes where user_id = '" + user + "'");
    }

    private static String sequenceOf(String session) {
        return query("select string_agg(event_id, '、' order by id) from notifications where session_id = '"
                + session + "'");
    }

    private interface Action {
        void run() throws Exception;
    }

    private static void quietly(Action action) {
        try {
            action.run();
        } catch (Exception e) {
            // 出错是预料之中的，看后面的结果
        }
    }

    private static Exception rethrow(Throwable cause) {
        if (cause instanceof Error error) throw error;
        return (Exception) cause;
    }

    private static Connection connect() throws SQLException {
        return DriverManager.getConnection(
                JudgeServices.JDBC_URL, JudgeServices.DB_USER, JudgeServices.DB_PASSWORD);
    }

    private static final class Admin {
        static final Connection CONNECTION = open();

        private static Connection open() {
            try {
                return connect();
            } catch (SQLException e) {
                throw new IllegalStateException(e);
            }
        }
    }

    private static synchronized void update(String sql) throws SQLException {
        try (var statement = Admin.CONNECTION.createStatement()) {
            statement.execute(sql);
        }
    }

    private static synchronized String query(String sql) {
        try (var statement = Admin.CONNECTION.createStatement();
                ResultSet rows = statement.executeQuery(sql)) {
            return rows.next() ? rows.getString(1) : null;
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }
}
