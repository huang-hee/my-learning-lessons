package com.mll.lesson;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class App {
    private App() {}

    public static void main(String[] args) {
        List<ToolCall> calls =
                List.of(
                        new ToolCall("search_notes", Map.of("query", "HashMap")),
                        new ToolCall("read_note", Map.of("id", "n1")),
                        new ToolCall("search_notes", Map.of("query", "HashMap")));
        System.out.println("要执行的工具调用：");
        for (ToolCall call : RunStats.uniqueCalls(calls)) {
            System.out.println("  " + call.name() + " " + call.args());
        }

        List<Usage> usages =
                List.of(
                        new Usage("gpt", 800),
                        new Usage("claude", 1200),
                        new Usage("gemini", 500),
                        new Usage("claude", 300));
        Map<String, Long> tokens = RunStats.tokensByModel(usages);
        System.out.println("各模型的 token：" + tokens);
        System.out.println("用量前两名：" + RunStats.topModels(tokens, 2));

        Map<String, RunStatus> runs = new HashMap<>();
        runs.put("r1", RunStatus.COMPLETED);
        runs.put("r2", RunStatus.RUNNING);
        runs.put("r3", RunStatus.FAILED);
        System.out.println("清理了 " + RunStats.removeFinished(runs) + " 个运行，剩下 " + runs);

        SessionCache cache = new SessionCache(2);
        cache.put(new Session("s1", "集合怎么选"));
        cache.put(new Session("s2", "写周报"));
        cache.get("s1");
        cache.put(new Session("s3", "查天气"));
        System.out.println("缓存里的会话：" + cache.ids());
    }
}
