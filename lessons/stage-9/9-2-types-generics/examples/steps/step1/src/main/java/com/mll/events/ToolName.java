package com.mll.events;

/** 工具名。模型返回的大小写不固定，"Save_Note" 和 "save_note" 是同一个工具。 */
public final class ToolName {
    private final String value;

    public ToolName(String value) {
        this.value = value.strip();
    }

    @Override
    public String toString() {
        return value;
    }
}
