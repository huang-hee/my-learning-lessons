package com.mll.lesson;

/** 一批日志的汇总：次数、错误数、平均耗时。 */
public record Summary(long calls, long errors, double averageMs) {}
