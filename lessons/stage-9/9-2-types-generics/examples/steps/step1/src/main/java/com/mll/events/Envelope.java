package com.mll.events;

/** 给事件加上序号。 */
public record Envelope(long seq, RunEvent event) {}
