package com.mll.lesson;

/** 读取导出的会话文件，每行一条消息：角色|token 数|内容 */
public final class SessionReader {
    private final SessionSource source;

    public SessionReader(SessionSource source) {
        this.source = source;
    }

    static Message parseLine(String line, int number) {
        return null;
    }

    public Session load(String id) {
        return null;
    }
}
