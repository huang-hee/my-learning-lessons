package com.mll.lesson;

import java.util.concurrent.atomic.AtomicInteger;

/** 数一共调用了多少次工具，服务关闭时存成一条笔记。 */
public class UsageCounter {
    private final NoteStore notes;
    private final AtomicInteger calls = new AtomicInteger();

    public UsageCounter(NoteStore notes) {
        this.notes = notes;
    }

    public void increment() {
        calls.incrementAndGet();
    }

    public void save() {
        notes.add("上次运行一共调用了 " + calls.get() + " 次工具");
    }
}
