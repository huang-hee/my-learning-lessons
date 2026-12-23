package com.mll.lesson;

/** 一次调用的结果。text 在成功时是工具的输出，其他时候是原因。 */
public record ToolResult(String tool, Status status, String text) {
    public enum Status {
        OK,
        FAILED,
        TIMED_OUT
    }
}
