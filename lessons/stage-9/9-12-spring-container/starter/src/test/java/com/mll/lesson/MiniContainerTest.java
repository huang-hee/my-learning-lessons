package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;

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
}
