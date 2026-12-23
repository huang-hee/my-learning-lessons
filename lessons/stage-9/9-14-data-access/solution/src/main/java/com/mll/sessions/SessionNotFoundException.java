package com.mll.sessions;

public class SessionNotFoundException extends RuntimeException {
    public SessionNotFoundException(String id) {
        super("会话不存在：" + id);
    }
}
