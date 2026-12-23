package demo;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import javax.sql.DataSource;

/** 自己写一个最小的事务代理：连接绑在线程上，方法前后加上开始和结束。 */
public class HandMade {
    interface Recorder {
        void finish(String runId, String event) throws SQLException;
    }

    // region holder
    /** 当前线程正在用的连接。SQL 都从这里取连接，不自己去借。 */
    static final ThreadLocal<Connection> CURRENT = new ThreadLocal<>();

    static class JdbcRecorder implements Recorder {
        @Override
        public void finish(String runId, String event) throws SQLException {
            Connection connection = CURRENT.get();
            try (Statement sql = connection.createStatement()) {
                sql.execute("insert into runs values ('"
                        + runId + "', 'succeeded')");
                sql.execute("insert into events (run_id, type) values ('"
                        + runId + "', '" + event + "')");
            }
        }
    }
    // endregion holder

    // region proxy
    static Recorder transactional(DataSource pool, Recorder target) {
        return (Recorder) Proxy.newProxyInstance(
                HandMade.class.getClassLoader(),
                new Class<?>[] {Recorder.class},
                (proxy, method, args) -> {
                    Connection connection = pool.getConnection();
                    connection.setAutoCommit(false);
                    CURRENT.set(connection);
                    try {
                        Object result = method.invoke(target, args);
                        connection.commit();
                        return result;
                    } catch (InvocationTargetException e) {
                        connection.rollback();
                        throw e.getCause();
                    } finally {
                        CURRENT.remove();
                        connection.close();
                    }
                });
    }
    // endregion proxy

    public static void main(String[] args) {
        try (var app = Demo.start()) {
            Store store = app.getBean(Store.class);
            Recorder recorder =
                    transactional(app.getBean(DataSource.class), new JdbcRecorder());
            System.out.println("写成功：" + Demo.attempt(() -> recorder.finish("r1", "run.completed"))
                    + "，r1：" + store.show("r1"));
            System.out.println("第二条失败：" + Demo.attempt(() -> recorder.finish("r2", ""))
                    + "，r2：" + store.show("r2"));
        }
    }
}
