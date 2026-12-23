package com.mll.runs;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 四张表的读写。每个方法一条 SQL，自己不管事务，事务由调用它的服务决定。 */
@Repository
public class RunStore {
    private final JdbcClient jdbc;

    RunStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    void insertRun(String runId) {
        jdbc.sql("insert into runs (id) values (:id)").param("id", runId).update();
    }

    /** 只有进行中的运行才能结束，已经结束的抛出 IllegalStateException。 */
    void endRun(String runId, String status) {
        int changed = jdbc.sql("update runs set status = :status where id = :id and status = 'running'")
                .param("status", status)
                .param("id", runId)
                .update();
        if (changed == 0) throw new IllegalStateException("运行 " + runId + " 不在进行中");
    }

    void insertMessage(String runId, String role, String content) {
        jdbc.sql("insert into messages (run_id, role, content) values (:run, :role, :content)")
                .param("run", runId)
                .param("role", role)
                .param("content", content)
                .update();
    }

    /** 用户在这次运行里问了什么。 */
    String question(String runId) {
        return jdbc.sql("select content from messages where run_id = :run and role = 'user'")
                .param("run", runId)
                .query(String.class)
                .single();
    }

    // region counters
    /** 取下一个事件序号。这一行锁到事务结束，所以序号不会重复。 */
    int nextSeq(String runId) {
        return jdbc.sql("""
                update runs set last_seq = last_seq + 1
                where id = :id returning last_seq
                """)
                .param("id", runId)
                .query(Integer.class)
                .single();
    }

    /** 笔记数加一，返回加完以后的数。同样锁住这一行，并发时也不会数错。 */
    int countNote(String runId) {
        return jdbc.sql("""
                update runs set note_count = note_count + 1
                where id = :id returning note_count
                """)
                .param("id", runId)
                .query(Integer.class)
                .single();
    }
    // endregion counters

    void insertEvent(RunEvent event) {
        jdbc.sql("insert into events values (:run, :seq, :type, :data)")
                .param("run", event.runId())
                .param("seq", event.seq())
                .param("type", event.type())
                .param("data", event.data())
                .update();
    }

    void insertNote(String runId, Note note) {
        jdbc.sql("insert into notes (run_id, title, body) values (:run, :title, :body)")
                .param("run", runId)
                .param("title", note.title())
                .param("body", note.body())
                .update();
    }
}
