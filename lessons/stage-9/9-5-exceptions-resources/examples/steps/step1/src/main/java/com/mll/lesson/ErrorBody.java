package com.mll.lesson;

/** 接口返回给调用方的错误。 */
public record ErrorBody(int status, String code, String message, boolean retryable) {}
