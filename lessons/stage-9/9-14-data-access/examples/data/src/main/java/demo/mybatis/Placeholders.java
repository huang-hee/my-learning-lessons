package demo.mybatis;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

/** #{} 和 ${} 的差别，以及动态 SQL 最后变成了什么。 */
@SpringBootApplication
public class Placeholders {
    public static void main(String[] args) {
        // MyBatis 用 debug 级别打印每条 SQL 和参数
        try (var app = SpringApplication.run(
                Placeholders.class, "--logging.level.demo.mybatis.SessionMapper=debug")) {
            JdbcClient jdbc = app.getBean(JdbcClient.class);
            jdbc.sql("create table sessions (id text, owner_id text, title text)").update();
            jdbc.sql("insert into sessions values ('s1', 'ada', '周报'), ('s2', 'bob', '工资')")
                    .update();
            SessionMapper mapper = app.getBean(SessionMapper.class);

            // region attack
            String input = "nobody' or '1' = '1";
            System.out.println("① #{}");
            mapper.byOwner(input);
            System.out.println("② ${}");
            System.out.println("   查到了：" + mapper.byOwnerUnsafe(input));
            // endregion attack

            System.out.println("③ 动态 SQL");
            mapper.search(null, null);
            mapper.search("ada", null);
            mapper.search("ada", "周");

            System.out.println("④ 同一个事务里查两次，中间用别的办法改掉");
            app.getBean(TransactionTemplate.class).executeWithoutResult(status -> {
                System.out.println("   " + mapper.byOwner("ada"));
                jdbc.sql("update sessions set title = '新标题' where id = 's1'").update();
                System.out.println("   " + mapper.byOwner("ada"));
            });
            System.out.println("   事务结束以后：" + mapper.byOwner("ada"));
        }
    }
}
