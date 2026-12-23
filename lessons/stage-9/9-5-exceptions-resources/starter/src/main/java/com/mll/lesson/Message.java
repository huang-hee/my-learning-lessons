package com.mll.lesson;

/** 会话里的一条消息。 */
public record Message(String role, int tokens, String text) {}
