package com.mll.lesson;

import java.util.List;

/** 一次会话的全部消息。 */
public record Session(String id, List<Message> messages) {
    public Session {
        messages = List.copyOf(messages);
    }
}
