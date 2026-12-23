package com.mll.lesson;

import java.lang.reflect.InvocationTargetException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/** 迷你容器：按构造器的参数类型装配组件。每个组件只有一个构造器。 */
public class MiniContainer {
    private final List<Class<?>> components;
    private final List<PostProcessor> postProcessors = new ArrayList<>();
    // region fields
    private final Map<Class<?>, Object> singletons = new HashMap<>();
    private final List<Class<?>> creating = new ArrayList<>(); // 正在创建
    // endregion fields

    public MiniContainer(List<Class<?>> components) {
        this.components = List.copyOf(components);
    }

    public void addPostProcessor(PostProcessor postProcessor) {
        postProcessors.add(postProcessor);
    }

    /** 取出 type 类型的组件，type 可以是组件的类，也可以是它实现的接口。 */
    // region get
    public <T> T get(Class<T> type) {
        List<Class<?>> candidates = new ArrayList<>();
        for (Class<?> component : components) {
            if (type.isAssignableFrom(component)) {
                candidates.add(component);
            }
        }
        String name = type.getSimpleName();
        if (candidates.isEmpty()) {
            throw new IllegalStateException("没有组件：" + name);
        }
        if (candidates.size() > 1) {
            String text = name + " 有不止一个候选：" + names(candidates);
            throw new IllegalStateException(text);
        }
        return type.cast(singleton(candidates.get(0)));
    }
    // endregion get

    // region singleton
    private Object singleton(Class<?> component) {
        Object existing = singletons.get(component);
        if (existing != null) return existing;

        if (creating.contains(component)) {
            List<Class<?>> path = new ArrayList<>(creating);
            path.add(component);
            throw new IllegalStateException("循环依赖：" + names(path));
        }
        creating.add(component);
        try {
            Object created = create(component);
            for (PostProcessor processor : postProcessors) {
                created = processor.process(created);
            }
            singletons.put(component, created);
            return created;
        } finally {
            creating.remove(component);
        }
    }
    // endregion singleton

    // region create
    private Object create(Class<?> component) {
        var constructor = component.getDeclaredConstructors()[0];
        List<Object> arguments = new ArrayList<>();
        for (Class<?> parameter : constructor.getParameterTypes()) {
            arguments.add(get(parameter));
        }
        try {
            return constructor.newInstance(arguments.toArray());
        } catch (InvocationTargetException e) {
            String text = component.getSimpleName() + " 的构造器抛出异常";
            throw new IllegalStateException(text, e.getCause());
        } catch (ReflectiveOperationException e) {
            String text = "不能创建 " + component.getSimpleName();
            throw new IllegalStateException(text, e);
        }
    }

    private static String names(List<Class<?>> types) {
        return types.stream()
                .map(Class::getSimpleName)
                .collect(Collectors.joining(" → "));
    }
    // endregion create
}
