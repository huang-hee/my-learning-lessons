package com.mll.lesson;

import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/** 示例程序：三次运行同时调用几个慢的上游。 */
public class App {
    public static void main(String[] args) throws Exception {
        try (FakeUpstreams upstreams = new FakeUpstreams()) {
            ToolGateway gateway =
                    new ToolGateway(
                            List.of(
                                    new Tool("search_notes", "notes", in -> upstreams.call(300, in)),
                                    new Tool("search_mail", "mail", in -> upstreams.call(500, in)),
                                    new Tool("export_report", "report", in -> upstreams.call(9000, in))),
                            Map.of("notes", 2, "mail", 5, "report", 1),
                            Duration.ofSeconds(2));
            List<ToolCall> calls =
                    List.of(
                            new ToolCall("search_notes", "budget"),
                            new ToolCall("search_mail", "budget"),
                            new ToolCall("export_report", "2026"),
                            new ToolCall("send_fax", "hello"));

            System.out.println("第一幕：一次运行里调四个工具，限时 2 秒");
            long begin = System.nanoTime();
            for (ToolResult result : gateway.runAll(calls)) System.out.println("  " + result);
            System.out.println("  用了 " + since(begin) + " 毫秒");

            System.out.println("第二幕：六次运行同时查笔记，这个上游同时只收 2 个");
            long second = System.nanoTime();
            try (var runs = Executors.newVirtualThreadPerTaskExecutor()) {
                for (int i = 1; i <= 6; i++) {
                    int run = i;
                    runs.submit(() -> {
                        gateway.runAll(calls.subList(0, 1));
                        System.out.println("  运行 " + run + " 在第 " + since(second) + " 毫秒拿到结果");
                        return null;
                    });
                }
            }
        }

        System.out.println("第三幕：一千个调用同时要令牌，换一次令牌要 300 毫秒");
        AtomicInteger fetched = new AtomicInteger();
        Clock clock = Clock.systemUTC();
        TokenCache tokens =
                new TokenCache(
                        () -> {
                            Thread.sleep(300);
                            return new Token("token-" + fetched.incrementAndGet(), clock.instant().plusSeconds(60));
                        },
                        clock);
        long third = System.nanoTime();
        try (var callers = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i = 0; i < 1000; i++) callers.submit(tokens::get);
            Thread.startVirtualThread(() -> System.out.println("  和令牌无关的虚拟线程在第 " + since(third) + " 毫秒开始"));
        }
        System.out.println("  换了 " + fetched + " 次令牌，用了 " + since(third) + " 毫秒");
    }

    private static long since(long begin) {
        return (System.nanoTime() - begin) / 1_000_000;
    }
}
