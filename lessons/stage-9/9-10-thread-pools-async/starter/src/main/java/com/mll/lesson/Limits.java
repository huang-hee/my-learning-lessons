package com.mll.lesson;

import java.time.Duration;

/**
 * 执行工具的限制。
 *
 * @param maxConcurrent 最多同时执行几个
 * @param queueCapacity 最多排队几个，至少是 1；不小于一批最多的个数，才保证空闲时一批都接得下
 * @param timeout 每个调用从提交算起最多多久，包括排队
 * @param grace 关闭时最多等在途的工具多久
 */
public record Limits(int maxConcurrent, int queueCapacity, Duration timeout, Duration grace) {}
