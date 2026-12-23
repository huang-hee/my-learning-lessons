package com.mll.lesson;

import java.lang.management.ManagementFactory;
import java.lang.management.MemoryPoolMXBean;
import java.nio.file.Path;

/** 反复换版本、反复调用，每 1000 轮报一次内存。先运行过 App，target/plugins 里才有插件。 */
public final class Stress {
    private Stress() {}

    // region stress
    static void run(ToolRegistry registry, int rounds) throws ReflectiveOperationException {
        String longInput = "长".repeat(10_000);
        for (int i = 1; i <= rounds; i++) {
            Path dir = Path.of("target", "plugins", i % 2 == 0 ? "v2" : "v1");
            registry.install("weather", dir, "com.mll.plugins.Weather");
            registry.call("weather", longInput);
            if (i % 1000 == 0) report(i);
        }
    }
    // endregion stress

    private static void report(int round) {
        System.gc();
        var memory = ManagementFactory.getMemoryMXBean();
        long metaspace =
                ManagementFactory.getMemoryPoolMXBeans().stream()
                        .filter(pool -> pool.getName().equals("Metaspace"))
                        .mapToLong(pool -> pool.getUsage().getUsed())
                        .sum();
        System.out.printf(
                "第 %d 轮：堆 %.1f MB，元空间 %.1f MB，已加载的类 %d 个%n",
                round,
                memory.getHeapMemoryUsage().getUsed() / 1048576.0,
                metaspace / 1048576.0,
                ManagementFactory.getClassLoadingMXBean().getLoadedClassCount());
    }

    public static void main(String[] args) throws ReflectiveOperationException {
        run(new ToolRegistry(), 5000);
        System.out.println("5000 轮跑完，没有内存溢出");
    }
}
