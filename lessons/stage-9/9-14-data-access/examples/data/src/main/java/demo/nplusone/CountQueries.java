package demo.nplusone;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import java.util.List;
import java.util.function.Supplier;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.data.domain.Limit;
import org.springframework.transaction.support.TransactionTemplate;

/** 数一数列出 20 个会话执行了几条 SQL。 */
@SpringBootApplication
public class CountQueries {
    public static void main(String[] args) {
        try (var app = SpringApplication.run(CountQueries.class, args)) {
            Sessions sessions = app.getBean(Sessions.class);
            var tx = app.getBean(TransactionTemplate.class);
            var factory = app.getBean(EntityManagerFactory.class).unwrap(SessionFactory.class);
            for (int i = 1; i <= 20; i++) {
                Session session = new Session("s%02d".formatted(i), "会话 " + i);
                for (int j = 0; j < 50; j++) {
                    session.add("第 " + (j + 1) + " 条消息");
                }
                tx.executeWithoutResult(status -> app.getBean(EntityManager.class).persist(session));
            }
            Statistics count = factory.getStatistics();
            show("什么都不做", tx, count, sessions::all);
            show("join fetch", tx, count, sessions::allWithJoinFetch);
            show("@EntityGraph", tx, count, sessions::allWithEntityGraph);
            show("join fetch 再取前 5 个", tx, count, () -> sessions.firstWithJoinFetch(Limit.of(5)));
            // 上面数的是返回的会话里的消息，这里数实际从数据库取出来的
            System.out.println("   从数据库取出了 "
                    + count.getEntityStatistics(Message.class.getName()).getLoadCount() + " 条消息");
        }
    }

    // region show
    private static void show(
            String title,
            TransactionTemplate tx,
            Statistics count,
            Supplier<List<Session>> query) {
        count.clear();
        int messages = tx.execute(status -> {
            int total = 0;
            for (Session session : query.get()) {
                // 第一次用到 messages 时才去查
                total += session.getMessages().size();
            }
            return total;
        });
        System.out.println(title + "：" + count.getPrepareStatementCount()
                + " 条 SQL，读了 " + messages + " 条消息");
    }
    // endregion show
}
