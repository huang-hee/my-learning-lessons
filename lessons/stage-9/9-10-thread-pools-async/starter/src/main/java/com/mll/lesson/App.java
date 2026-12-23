package com.mll.lesson;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** 示例程序：正常、部分失败、太忙、叫停、关闭，五种情况各跑一遍。 */
public class App {
    private static final Map<String, Tool> TOOLS = Map.of(
            "search_notes", args -> {
                Thread.sleep(200);
                return "找到 3 条和「" + args + "」有关的笔记";
            },
            "broken", args -> {
                throw new IllegalStateException("搜索服务返回 500");
            },
            "slow_report", args -> {
                Thread.sleep(3000);
                return "报告写好了";
            });

    private static final Limits LIMITS =
            new Limits(3, 4, Duration.ofMillis(800), Duration.ofMillis(300));

    public static void main(String[] args) throws Exception {
        try (ToolRunner runner = new ToolRunner(TOOLS, LIMITS)) {
            show("① 三个工具各要 200 毫秒，同时最多 3 个", runner, searches(3));
            show("② 一个出错，一个太慢，另外一个照常返回", runner, List.of(
                    new ToolCall("c1", "search_notes", "买菜"),
                    new ToolCall("c2", "broken", ""),
                    new ToolCall("c3", "slow_report", "")));
            // 换一个新的：线程都还没建，前 3 个直接执行，接着 4 个排队，被拒绝的总是最后两个
            try (ToolRunner fresh = new ToolRunner(TOOLS, LIMITS)) {
                show("③ 一次来 9 个，3 个执行、4 个排队，剩下的放不下", fresh, searches(9));
            }

            System.out.println("④ 用户点了停止");
            Thread run = new Thread(() -> {
                try {
                    runner.runAll(List.of(new ToolCall("c1", "slow_report", "")));
                    System.out.println("   没有停下来");
                } catch (InterruptedException e) {
                    System.out.println("   runAll 抛出 InterruptedException");
                } catch (RuntimeException e) {
                    System.out.println("   runAll 抛出了别的：" + e);
                }
            }, "run-1");
            run.start();
            Thread.sleep(200);
            run.interrupt();
            run.join();
        }

        ToolRunner closing = new ToolRunner(TOOLS, LIMITS);
        System.out.println("⑤ 服务关闭时还有一个工具在执行，宽限 300 毫秒");
        Thread inFlight = new Thread(() -> {
            try {
                print(closing.runAll(List.of(new ToolCall("c1", "search_notes", "买菜"))));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }, "run-2");
        inFlight.start();
        Thread.sleep(50);
        closing.close();
        inFlight.join();
        long left = Thread.getAllStackTraces().keySet().stream()
                .filter(thread -> thread.getName().startsWith("tool-"))
                .count();
        System.out.println("   关闭之后，还有 " + left + " 个工具线程");
    }

    private static List<ToolCall> searches(int count) {
        List<ToolCall> calls = new ArrayList<>();
        for (int i = 1; i <= count; i++) calls.add(new ToolCall("c" + i, "search_notes", "第 " + i + " 天"));
        return calls;
    }

    private static void show(String title, ToolRunner runner, List<ToolCall> calls) {
        System.out.println(title);
        long begin = System.nanoTime();
        try {
            print(runner.runAll(calls));
        } catch (Exception e) {
            System.out.println("   整批失败：" + e);
        }
        System.out.println("   用了约 " + (System.nanoTime() - begin) / 100_000_000 * 100 + " 毫秒");
    }

    private static void print(List<ToolResult> results) {
        for (ToolResult result : results) {
            System.out.println("   " + result.callId() + " " + result.status() + "：" + result.output());
        }
    }
}
