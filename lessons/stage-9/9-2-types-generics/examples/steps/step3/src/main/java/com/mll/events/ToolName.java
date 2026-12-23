package com.mll.events;

import java.util.Locale;

/** 工具名。模型返回的大小写不固定，"Save_Note" 和 "save_note" 是同一个工具。 */
public final class ToolName {
    // region name
    private final String value;
    private final String key;

    public ToolName(String value) {
        this.value = value.strip();
        this.key = this.value.toLowerCase(Locale.ROOT);
    }

    @Override
    public boolean equals(Object other) {
        return other instanceof ToolName name && key.equals(name.key);
    }

    @Override
    public int hashCode() {
        return key.hashCode();
    }
    // endregion name

    @Override
    public String toString() {
        return value;
    }
}
