package demo.version;

import jakarta.persistence.EntityManager;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/** 甲和乙都先读再改，甲改标题，乙改标签。 */
@SpringBootApplication
public class LostUpdate {
    public static void main(String[] args) {
        try (var app = SpringApplication.run(LostUpdate.class, "--spring.jpa.show-sql=true")) {
            EntityManager entities = app.getBean(EntityManager.class);
            // 每次都是一个独立的事务，嵌在里面的也一样
            TransactionTemplate tx =
                    new TransactionTemplate(app.getBean(PlatformTransactionManager.class));
            tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            System.out.println("---- 以上是启动时建表 ----");

            tx.executeWithoutResult(status -> {
                Plain plain = new Plain();
                plain.id = "p1";
                plain.title = "旧标题";
                entities.persist(plain);
                Versioned versioned = new Versioned();
                versioned.id = "v1";
                versioned.title = "旧标题";
                entities.persist(versioned);
            });

            System.out.println("① 没有版本号");
            // region plain
            tx.executeWithoutResult(b -> {
                Plain mine = entities.find(Plain.class, "p1");
                // 乙读完还没改，甲改完标题先提交了
                tx.executeWithoutResult(a ->
                        entities.find(Plain.class, "p1").title = "甲改的标题");
                mine.tag = "乙加的标签";
            });
            // endregion plain
            System.out.println("   结果：" + tx.execute(s -> entities.find(Plain.class, "p1")));

            System.out.println("② 有 @Version");
            try {
                tx.executeWithoutResult(b -> {
                    Versioned mine = entities.find(Versioned.class, "v1");
                    tx.executeWithoutResult(a ->
                            entities.find(Versioned.class, "v1").title = "甲改的标题");
                    mine.tag = "乙加的标签";
                });
            } catch (ObjectOptimisticLockingFailureException e) {
                System.out.println("   乙提交时：" + e.getClass().getSimpleName());
            }
            System.out.println("   结果：" + tx.execute(s -> entities.find(Versioned.class, "v1")));
        }
    }
}
