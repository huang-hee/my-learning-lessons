package com.mll.sessions;

/** 会话在读出来以后，已经被别人改过了。 */
public class SessionConflictException extends RuntimeException {
    public SessionConflictException(String id) {
        super("会话已经被别人改过了：" + id);
    }
}
