package com.mll.agentcore.store;

import com.mll.agentcore.Todo;
import com.mll.agentcore.domain.EventData;
import com.mll.agentcore.domain.RunEvent;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class EventStore {

    private final JdbcClient db;
    private final Json json;

    public EventStore(JdbcClient db, Json json) {
        this.db = db;
        this.json = json;
    }

    // region 写事件
    /**
     * 序号取任务的 last_seq + 1。加一和取回新值是同一条 UPDATE … RETURNING，
     * 不用先查再写，两个线程不会拿到同一个序号。
     */
    public long insert(String runId, EventData data, String createdAt) {
        // TODO 第 1 步：先给任务的 last_seq 加一并取回新值，再插入事件。data 用 json.write 转成文本。
        throw Todo.unfinished(1, "EventStore.insert");
    }
    // endregion 写事件

    // region 读事件
    /** 序号大于 after 的事件，最多 limit 条。 */
    public List<RunEvent> listAfter(String runId, long after, int limit) {
        // TODO 第 1 步：序号大于 after 的，按序号排序，最多 limit 条。RunEvent 的字段见 domain/RunEvent.java。
        throw Todo.unfinished(1, "EventStore.listAfter");
    }
    // endregion 读事件
}
