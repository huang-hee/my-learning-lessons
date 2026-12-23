package com.mll.lesson;

import java.util.ArrayList;
import java.util.List;

/** 迷你容器：按构造器的参数类型装配组件。每个组件只有一个构造器。 */
public class MiniContainer {
    private final List<Class<?>> components;
    private final List<PostProcessor> postProcessors = new ArrayList<>();

    public MiniContainer(List<Class<?>> components) {
        this.components = List.copyOf(components);
    }

    public void addPostProcessor(PostProcessor postProcessor) {
        postProcessors.add(postProcessor);
    }

    /** 取出 type 类型的组件，type 可以是组件的类，也可以是它实现的接口。 */
    public <T> T get(Class<T> type) {
        throw new IllegalStateException("还没有实现");
    }
}
