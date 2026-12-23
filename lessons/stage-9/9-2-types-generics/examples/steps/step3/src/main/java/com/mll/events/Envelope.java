package com.mll.events;

import java.util.Objects;

// region envelope
/** 给事件加上序号。T 记住里面装的是哪一种事件。 */
public record Envelope<T extends RunEvent>(long seq, T event) {
    public Envelope {
        if (seq < 1) throw new IllegalArgumentException("序号从 1 开始：" + seq);
        Objects.requireNonNull(event, "event");
    }
}
// endregion envelope
