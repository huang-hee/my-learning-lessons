package demo.states;

import jakarta.persistence.EntityManager;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.transaction.support.TransactionTemplate;

/** 一个实体从新建到删除，看每一步执行了什么 SQL。 */
@SpringBootApplication
public class EntityStates {
    public static void main(String[] args) {
        try (var app = SpringApplication.run(EntityStates.class, "--spring.jpa.show-sql=true")) {
            run(app.getBean(EntityManager.class), app.getBean(TransactionTemplate.class));
        }
    }

    private static void run(EntityManager entities, TransactionTemplate tx) {
        say("---- 以上是启动时建表 ----");
        // region persist
        tx.executeWithoutResult(status -> {
            Session session = new Session("s1", "周报");
            say("① 新建对象，受管：" + entities.contains(session));
            entities.persist(session);
            say("   persist 之后，受管：" + entities.contains(session) + "，准备提交");
        });
        // endregion persist

        // region dirty
        tx.executeWithoutResult(status -> {
            say("② 查出来，只调用 setTitle");
            Session session = entities.find(Session.class, "s1");
            session.setTitle("周报（第 2 版）");
            say("   再查一次，是同一个对象："
                    + (entities.find(Session.class, "s1") == session) + "，准备提交");
        });
        // endregion dirty

        // region detached
        say("③ 事务结束以后再改");
        Session detached = tx.execute(status -> entities.find(Session.class, "s1"));
        detached.setTitle("不会写进数据库");
        say("   改完了，没有任何 SQL。用 merge 合并回去：");
        tx.executeWithoutResult(status -> entities.merge(detached));
        // endregion detached

        // region remove
        say("④ 删除");
        tx.executeWithoutResult(status ->
                entities.remove(entities.find(Session.class, "s1")));
        // endregion remove
    }

    private static void say(String text) {
        System.out.println(text);
    }
}
