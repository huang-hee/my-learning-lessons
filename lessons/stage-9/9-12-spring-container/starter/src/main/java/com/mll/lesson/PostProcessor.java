package com.mll.lesson;

/** 组件创建好之后给一次加工的机会：返回原对象，或者返回替换它的代理。 */
@FunctionalInterface
public interface PostProcessor {
    Object process(Object created);
}
