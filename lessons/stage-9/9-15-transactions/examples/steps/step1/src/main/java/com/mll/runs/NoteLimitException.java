package com.mll.runs;

/** 一次运行存的笔记太多了。调用方必须处理，所以是受检异常。 */
public class NoteLimitException extends Exception {
    public NoteLimitException(String runId, int limit) {
        super("运行 " + runId + " 最多保存 " + limit + " 条笔记");
    }
}
