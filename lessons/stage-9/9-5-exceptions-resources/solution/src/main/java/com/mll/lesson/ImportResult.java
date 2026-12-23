package com.mll.lesson;

/** 导入一个会话的结果：成功时 error 是 null，失败时 messages 是 0。 */
public record ImportResult(String id, int messages, ErrorBody error) {}
