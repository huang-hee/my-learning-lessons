package com.mll.lesson;

import java.sql.SQLException;

/** 只打印动作、不真的写数据库，用来看先后顺序。写入 offline 时假装数据库断开了。 */
final class PrintingStore implements SessionStore {
    @Override
    public void begin() {
        System.out.println("  begin");
    }

    @Override
    public void insert(Session session) throws SQLException {
        System.out.println("  insert " + session.id() + "，" + session.messages().size() + " 条消息");
        if (session.id().equals("offline")) throw new SQLException("连接断开");
    }

    @Override
    public void commit() {
        System.out.println("  commit");
    }

    @Override
    public void rollback() {
        System.out.println("  rollback");
    }
}
