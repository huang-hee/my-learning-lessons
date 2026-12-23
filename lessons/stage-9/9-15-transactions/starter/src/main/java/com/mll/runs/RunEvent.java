package com.mll.runs;

/** 一次运行里发生的一件事。seq 在同一次运行里从 1 开始递增。 */
public record RunEvent(String runId, int seq, String type, String data) {}
