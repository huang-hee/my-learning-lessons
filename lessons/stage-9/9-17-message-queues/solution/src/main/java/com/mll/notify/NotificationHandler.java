package com.mll.notify;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** 收到一个事件以后要做的事：写一条通知，未读数加一。 */
@Component
public class NotificationHandler {
    private final JdbcClient jdbc;

    public NotificationHandler(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // region handle
    /** 同一个事件处理多少次都只生效一次。返回这一次有没有真的写。 */
    @Transactional
    public boolean handle(NotifyEvent event) {
        int first = jdbc.sql("""
                        insert into processed_events (event_id) values (:id)
                        on conflict do nothing
                        """)
                .param("id", event.id())
                .update();
        if (first == 0) return false;
        jdbc.sql("""
                        insert into notifications
                          (event_id, user_id, session_id, content)
                        values (:id, :userId, :sessionId, :content)
                        """)
                .param("id", event.id())
                .param("userId", event.userId())
                .param("sessionId", event.sessionId())
                .param("content", event.text())
                .update();
        jdbc.sql("""
                        insert into inboxes (user_id, unread) values (:userId, 1)
                        on conflict (user_id)
                        do update set unread = inboxes.unread + 1
                        """)
                .param("userId", event.userId())
                .update();
        return true;
    }
    // endregion handle
}
