package demo.ddl;

import org.flywaydb.core.api.exception.FlywayValidateException;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.autoconfigure.domain.EntityScan;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 把字段 title 改名成 name：让 Hibernate 自动改表，和用 Flyway 迁移。 */
public class DdlAuto {
    @Configuration
    @EnableAutoConfiguration
    @EntityScan("demo.ddl.before")
    static class Before {}

    @Configuration
    @EnableAutoConfiguration
    @EntityScan("demo.ddl.after")
    static class After {}

    public static void main(String[] args) {
        System.out.println("① ddl-auto=update");
        try (var app = start(Before.class, "--spring.jpa.hibernate.ddl-auto=update")) {
            app.getBean(JdbcClient.class).sql("insert into sessions values ('s1', '周报')").update();
            print(app, "select * from sessions");
        }
        try (var app = start(After.class, "--spring.jpa.hibernate.ddl-auto=update")) {
            print(app, "select * from sessions");
            app.getBean(JdbcClient.class).sql("drop table sessions").update();
        }

        System.out.println("② Flyway，ddl-auto=validate");
        try (var app = flyway(Before.class, "first")) {
            app.getBean(JdbcClient.class).sql("insert into sessions values ('s1', '周报')").update();
            print(app, "select * from sessions");
        }
        try (var app = flyway(After.class, "first,classpath:migrations/second")) {
            print(app, "select * from sessions");
            print(app, "select version, description, checksum, success from flyway_schema_history");
        }

        System.out.println("③ 改了已经执行过的 V1");
        try (var app = flyway(After.class, "edited,classpath:migrations/second")) {
            print(app, "select * from sessions");
        } catch (Exception e) {
            Throwable cause = e;
            while (!(cause instanceof FlywayValidateException)) {
                cause = cause.getCause();
            }
            cause.getMessage().lines().limit(4).forEach(line -> System.out.println("   " + line));
        }
    }

    private static ConfigurableApplicationContext flyway(Class<?> config, String locations) {
        return start(
                config,
                "--spring.flyway.enabled=true",
                "--spring.flyway.locations=classpath:migrations/" + locations,
                "--spring.jpa.hibernate.ddl-auto=validate",
                "--logging.level.org.springframework=off");
    }

    private static ConfigurableApplicationContext start(Class<?> config, String... options) {
        return SpringApplication.run(config, options);
    }

    private static void print(ConfigurableApplicationContext app, String sql) {
        app.getBean(JdbcClient.class).sql(sql).query().listOfRows()
                .forEach(row -> System.out.println("   " + row));
    }
}
