package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class RunRegistryTest {
    @Test
    void startsOncePerSession() throws Exception {
        RunRegistry registry = new RunRegistry();
        AtomicInteger launched = new AtomicInteger();
        Together.run(8, index -> registry.startOrJoin("s1", () -> {
            sleep(50); // 启动得慢一点，让其他线程都赶上来
            return new Run("run-" + launched.incrementAndGet());
        }));
        assertEquals(1, launched.get());
    }

    @Test
    void lateFinishKeepsTheNewRun() {
        RunRegistry registry = new RunRegistry();
        Run old = registry.startOrJoin("s1", () -> new Run("run-1"));
        registry.finish("s1", old);
        Run current = registry.startOrJoin("s1", () -> new Run("run-2"));
        assertFalse(registry.finish("s1", old));
        assertEquals(current, registry.startOrJoin("s1", () -> new Run("run-3")));
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
