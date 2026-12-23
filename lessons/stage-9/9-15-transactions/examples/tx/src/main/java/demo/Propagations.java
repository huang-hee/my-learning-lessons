package demo;

import java.util.Map;
import java.util.TreeMap;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 七种传播方式，外面有事务和没有事务时各发生什么。 */
public class Propagations {
    public static void main(String[] args) {
        try (var app = Demo.start()) {
            PlatformTransactionManager manager = app.getBean(PlatformTransactionManager.class);
            JdbcClient jdbc = app.getBean(JdbcClient.class);
            TransactionTemplate outer = new TransactionTemplate(manager);
            Map<Propagation, String> rows = new TreeMap<>();
            for (Propagation propagation : Propagation.values()) {
                TransactionTemplate inner = new TransactionTemplate(manager);
                inner.setPropagationBehavior(propagation.value());

                String without = run(inner, jdbc, "");
                String within = outer.execute(status -> run(inner, jdbc, number(jdbc)));
                rows.put(propagation, without + " | " + within);
            }
            System.out.println("传播方式 | 外面没有事务 | 外面有事务");
            rows.forEach((name, text) -> System.out.println(name + " | " + text));
        }
    }

    private static String run(TransactionTemplate inner, JdbcClient jdbc, String outside) {
        try {
            return inner.execute(status -> {
                if (!TransactionSynchronizationManager.isActualTransactionActive()) return "没有事务";
                if (status.hasSavepoint()) return "外面的事务，加保存点";
                return number(jdbc).equals(outside) ? "外面的事务" : "新事务";
            });
        } catch (RuntimeException e) {
            return e.getClass().getSimpleName();
        }
    }

    /** 当前事务的编号，由 PostgreSQL 分配。 */
    private static String number(JdbcClient jdbc) {
        return jdbc.sql("select pg_current_xact_id()::text").query(String.class).single();
    }
}
