package demo;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 两张表的读写，自己不管事务。 */
@Repository
public class Store {
    private final JdbcClient jdbc;

    Store(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // region store
    void setStatus(String runId, String status) {
        jdbc.sql("""
                insert into runs values (:id, :status)
                on conflict (id) do update set status = excluded.status
                """)
                .param("id", runId).param("status", status).update();
    }

    /** type 是空字符串时违反表上的 check 约束，用来制造一次失败。 */
    void addEvent(String runId, String type) {
        jdbc.sql("insert into events (run_id, type) values (:run, :type)")
                .param("run", runId).param("type", type).update();
    }
    // endregion store

    /** 一次运行现在的样子：状态和全部事件。 */
    String show(String runId) {
        return jdbc.sql("""
                select status || '，事件 ' || coalesce(
                  (select string_agg(type, '、' order by id)
                   from events where run_id = runs.id), '（没有）')
                from runs where id = :id
                """)
                .param("id", runId).query(String.class).optional()
                .orElse("（没有这次运行）");
    }

    /** 现在用的是哪条连接：PostgreSQL 那一头的进程号。 */
    int connection() {
        return jdbc.sql("select pg_backend_pid()").query(Integer.class).single();
    }
}
