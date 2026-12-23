package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;

import java.lang.reflect.Proxy;
import java.util.List;
import org.junit.jupiter.api.Test;

/** 你自己的测试，在练习目录里用 mvn test 运行。 */
class MiniContainerTest {
    interface Store {
        String load();
    }

    static class MemoryStore implements Store {
        @Override
        public String load() {
            return "笔记";
        }
    }

    record Search(Store store) {}

    record Runner(Search search, Store store) {}

    @Test
    void createsDependenciesOnce() {
        MiniContainer container =
                new MiniContainer(List.of(Runner.class, Search.class, MemoryStore.class));
        Runner runner = container.get(Runner.class);
        assertSame(runner.store(), runner.search().store());
        assertSame(runner.store(), container.get(Store.class));
    }

    // region test-proxy
    @Test
    void postProcessorReplacesComponent() {
        MiniContainer container =
                new MiniContainer(List.of(Search.class, MemoryStore.class));
        container.addPostProcessor(created -> {
            if (!(created instanceof Store store)) return created;
            return Proxy.newProxyInstance(
                    Store.class.getClassLoader(),
                    new Class<?>[] {Store.class},
                    (proxy, method, args) ->
                            "代理：" + method.invoke(store, args));
        });
        Search search = container.get(Search.class);
        assertEquals("代理：笔记", search.store().load());
    }
    // endregion test-proxy
}
