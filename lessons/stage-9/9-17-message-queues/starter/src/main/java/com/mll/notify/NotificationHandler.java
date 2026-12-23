package com.mll.notify;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** 收到一个事件以后要做的事：写一条通知，未读数加一。 */
@Component
public class NotificationHandler {
    private final JdbcClient jdbc;

    public NotificationHandler(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 同一个事件处理多少次都只生效一次。返回这一次有没有真的写。 */
    public boolean handle(NotifyEvent event) {
        throw new UnsupportedOperationException("TODO 第 2 步");
    }
}
