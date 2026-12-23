package com.mll.lesson;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/** 审计记录，先存在内存里。 */
public class AuditLog {
    public record Entry(String tool, boolean ok, long millis) {}

    private final List<Entry> entries = new CopyOnWriteArrayList<>();

    public void add(Entry entry) {
        entries.add(entry);
    }

    public List<Entry> entries() {
        return List.copyOf(entries);
    }
}
