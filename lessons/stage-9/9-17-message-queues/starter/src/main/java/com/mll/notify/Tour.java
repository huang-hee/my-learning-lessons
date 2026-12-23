package com.mll.notify;

import java.io.IOException;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.function.BooleanSupplier;
import javax.sql.DataSource;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.connection.stream.PendingMessage;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** pnpm lesson demo 运行的演示，不用改。 */
@Component
@ConditionalOnProperty("notify.tour")
public class Tour implements ApplicationRunner {
    private interface Act {
        void play() throws Exception;
    }

    private final RunService runs;
    private final OutboxRelay relay;
    private final NotificationConsumer consumer;
    private final DeadLetters deadLetters;
    private final Partitions partitions;
    private final StringRedisTemplate redis;
    private final JdbcClient jdbc;
    private final DataSource database;

    public Tour(
            RunService runs,
            OutboxRelay relay,
            NotificationConsumer consumer,
            DeadLetters deadLetters,
            Partitions partitions,
            StringRedisTemplate redis,
            JdbcClient jdbc,
            DataSource database) {
        this.runs = runs;
        this.relay = relay;
        this.consumer = consumer;
        this.deadLetters = deadLetters;
        this.partitions = partitions;
        this.redis = redis;
        this.jdbc = jdbc;
        this.database = database;
    }

    @Override
    public void run(ApplicationArguments args) {
        play("第 1 幕　三次运行结束，事件先进发件箱，再转发到 Redis", this::outbox);
        play("第 2 幕　消费者写通知", this::consume);
        play("第 3 幕　写到一半，进程被杀，另一个实例接手", this::crash);
        play("第 4 幕　一直失败的消息进死信，后面的照常处理，修好以后重放", this::poison);
    }

    private static void play(String title, Act act) {
        System.out.println(title);
        try {
            act.play();
        } catch (UnsupportedOperationException e) {
            System.out.println("  还没有写：" + e.getMessage());
        } catch (Exception e) {
            System.out.println("  出错了：" + e);
        }
        System.out.println();
    }

    private void outbox() {
        run("r1", "周报", "ada");
        run("r2", "周报", "ada");
        run("r3", "旅行", "ada");
        runs.finish("r1", "succeeded", "第一版写好了");
        runs.finish("r2", "failed", "模型超时");
        runs.finish("r3", "succeeded", "行程排好了");
        System.out.println("  发件箱里没发的：" + count("select count(*) from outbox where sent_at is null"));
        System.out.println("  转发了 " + relay.relay() + " 条");
        for (String stream : partitions.all()) {
            System.out.println("  " + stream + "：" + redis.opsForStream().size(stream) + " 条");
        }
    }

    private void consume() {
        drain(Duration.ofSeconds(3), () -> count("select count(*) from notifications") >= 3);
        show("ada");
    }

    private void crash() throws Exception {
        run("r4", "合同", "bob");
        jdbc.sql("insert into inboxes values ('bob', 0)").update();
        runs.finish("r4", "succeeded", "条款核对完了");
        relay.relay();
        Process other;
        try (Connection lock = database.getConnection()) {
            // 锁住 bob 的未读数，让另一个进程停在写到一半的地方
            lock.setAutoCommit(false);
            lock.createStatement().executeQuery("select 1 from inboxes where user_id = 'bob' for update");
            other = startAnother();
            waitFor(Duration.ofSeconds(20), () -> !other.isAlive() || waiting());
            System.out.println("  另一个进程（" + other.pid() + "）领走了消息，写到一半");
            other.destroyForcibly().waitFor();
            System.out.println("  杀掉 " + other.pid());
            lock.rollback();
        }
        String stream = partitions.streamOf("合同");
        for (PendingMessage message : redis.opsForStream().pending(stream, Partitions.GROUP, Range.unbounded(), 1)) {
            System.out.println("  " + stream + " 里待确认：归 " + message.getConsumerName() + "，领走过 "
                    + message.getTotalDeliveryCount() + " 次");
        }
        drain(Duration.ofSeconds(10), () -> count("select count(*) from notifications where user_id = 'bob'") > 0);
        show("bob");
    }

    private void poison() throws SQLException {
        // 数据库拒绝写 eve 的未读数，模拟一处还没修的缺陷
        jdbc.sql("alter table inboxes add constraint not_eve check (user_id <> 'eve')").update();
        run("r5", "报销", "eve");
        run("r6", "报销", "ada");
        runs.finish("r5", "succeeded", "单子填好了");
        runs.finish("r6", "succeeded", "发票齐了");
        relay.relay();
        drain(Duration.ofSeconds(10), () -> count("select count(*) from notifications where session_id = '报销'") > 0);
        show("ada");
        List<DeadLetters.DeadLetter> letters = deadLetters.list();
        letters.forEach(letter -> System.out.println("  死信：" + letter.fields().get("detail") + "，处理了 "
                + letter.attempts() + " 次，" + letter.reason().lines().findFirst().orElse("")));
        jdbc.sql("alter table inboxes drop constraint not_eve").update();
        letters.forEach(letter -> deadLetters.replay(letter.id()));
        System.out.println("  去掉约束，重放死信");
        drain(Duration.ofSeconds(3), () -> count("select count(*) from notifications where user_id = 'eve'") > 0);
        show("eve");
    }

    private void run(String id, String session, String user) {
        jdbc.sql("insert into runs values (?, ?, ?)").params(id, session, user).update();
    }

    private void show(String user) {
        jdbc.sql("select content from notifications where user_id = ? order by id")
                .param(user)
                .query(String.class)
                .list()
                .forEach(content -> System.out.println("  " + user + " 收到　" + content));
        System.out.println("  " + user + " 未读 "
                + jdbc.sql("select coalesce(max(unread), 0) from inboxes where user_id = ?")
                        .param(user)
                        .query(Long.class)
                        .single());
    }

    private long count(String sql) {
        return jdbc.sql(sql).query(Long.class).single();
    }

    private boolean waiting() {
        return count("select count(*) from pg_stat_activity where wait_event_type = 'Lock'") > 0;
    }

    /** 轮流消费每个分区，直到 done。 */
    private void drain(Duration limit, BooleanSupplier done) {
        waitFor(limit, () -> {
            for (int i = 0; i < partitions.all().size(); i++) consumer.poll(i);
            return done.getAsBoolean();
        });
    }

    private static void waitFor(Duration limit, BooleanSupplier done) {
        long end = System.nanoTime() + limit.toNanos();
        while (!done.getAsBoolean() && System.nanoTime() < end) {
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                throw new IllegalStateException(e);
            }
        }
    }

    /** 同一个 jar 再起一个进程，这次打开后台线程。 */
    private static Process startAnother() throws IOException {
        ProcessBuilder builder = new ProcessBuilder(
                ProcessHandle.current().info().command().orElse("java"),
                "-Xmx256m",
                "-jar",
                System.getProperty("java.class.path"));
        builder.environment().put("NOTIFY_WORKERS", "true");
        builder.environment().put("NOTIFY_TOUR", "false");
        return builder.redirectErrorStream(true)
                .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                .start();
    }
}
