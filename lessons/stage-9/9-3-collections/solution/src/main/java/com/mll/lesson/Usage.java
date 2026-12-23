package com.mll.lesson;

/** 一次模型调用用掉的 token。 */
public record Usage(String model, long tokens) {}
