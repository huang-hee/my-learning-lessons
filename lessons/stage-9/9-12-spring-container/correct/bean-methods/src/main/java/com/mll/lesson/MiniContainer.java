package com.mll.lesson;

import java.lang.reflect.Constructor;
import java.util.Arrays;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** 不记「正在创建」的状态：从入口走到这里的路径当参数往下传。 */
public class MiniContainer {
    private final List<Class<?>> components;
    private final Map<Class<?>, Object> done = new IdentityHashMap<>();
    private PostProcessor pipeline = created -> created;

    public MiniContainer(List<Class<?>> components) {
        this.components = components;
    }

    public void addPostProcessor(PostProcessor next) {
        PostProcessor before = pipeline;
        pipeline = created -> next.process(before.process(created));
    }

    public <T> T get(Class<T> type) {
        return type.cast(find(type, List.of()));
    }

    private Object find(Class<?> type, List<Class<?>> path) {
        List<Class<?>> found =
                components.stream().filter(type::isAssignableFrom).collect(Collectors.toList());
        if (found.size() != 1) {
            String text = "要一个 " + type.getName() + "，找到 " + found.size() + " 个：" + found;
            throw new NoSuchElementException(text);
        }
        Class<?> component = found.get(0);
        if (done.containsKey(component)) return done.get(component);
        List<Class<?>> next = Stream.concat(path.stream(), Stream.of(component)).toList();
        if (path.contains(component)) {
            String circle = next.stream().map(Class::getSimpleName).collect(Collectors.joining(" 需要 "));
            throw new IllegalArgumentException("互相依赖：" + circle);
        }
        Object made = pipeline.process(build(component, next));
        done.put(component, made);
        return made;
    }

    private Object build(Class<?> component, List<Class<?>> path) {
        Constructor<?> constructor = component.getDeclaredConstructors()[0];
        Object[] arguments =
                Arrays.stream(constructor.getParameterTypes()).map(type -> find(type, path)).toArray();
        try {
            return constructor.newInstance(arguments);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("创建 " + component.getName() + " 失败", e);
        }
    }
}
