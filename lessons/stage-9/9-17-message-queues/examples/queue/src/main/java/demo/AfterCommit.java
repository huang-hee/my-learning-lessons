package demo;

import static demo.Services.JDBC;

import java.util.Map;
import javax.sql.DataSource;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/** 提交以后再发消息：发不出去时，调用的人不知道，消息也没有留下。 */
public class AfterCommit {
    record RunFinished(String runId) {}

    // region service
    static class Runs {
        private final ApplicationEventPublisher events;

        Runs(ApplicationEventPublisher events) {
            this.events = events;
        }

        @Transactional
        public void finish(String runId) {
            JDBC.sql("update runs set status = 'succeeded' where id = ?")
                    .param(runId)
                    .update();
            events.publishEvent(new RunFinished(runId));
        }
    }
    // endregion service

    // region sender
    static class Sender {
        private final StringRedisTemplate redis;

        Sender(StringRedisTemplate redis) {
            this.redis = redis;
        }

        @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
        public void send(RunFinished event) {
            redis.opsForStream().add("notify", Map.of("run", event.runId()));
        }
    }
    // endregion sender

    @Configuration
    @EnableTransactionManagement
    @Import({Runs.class, Sender.class})
    static class Config {
        @Bean
        DataSource dataSource() {
            return new DriverManagerDataSource(
                    System.getenv("SPRING_DATASOURCE_URL"),
                    System.getenv("SPRING_DATASOURCE_USERNAME"),
                    System.getenv("SPRING_DATASOURCE_PASSWORD"));
        }

        @Bean
        DataSourceTransactionManager transactionManager(DataSource dataSource) {
            return new DataSourceTransactionManager(dataSource);
        }

        /** 没有程序在听的端口，代表 Redis 正好连不上。 */
        @Bean
        StringRedisTemplate redis() {
            return Services.redis("redis://127.0.0.1:1");
        }
    }

    public static void main(String[] args) {
        JDBC.sql("create table runs (id text primary key, status text not null)").update();
        JDBC.sql("insert into runs values ('r1', 'running')").update();
        try (var context = new AnnotationConfigApplicationContext(Config.class)) {
            // region call
            context.getBean(Runs.class).finish("r1");
            System.out.println("finish 正常返回，没有异常");
            // endregion call
        }
        System.out.println("运行的状态："
                + JDBC.sql("select status from runs").query(String.class).single());
        System.out.println("Redis 里的消息：" + Services.STREAMS.size("notify") + " 条");
        System.exit(0);
    }
}
