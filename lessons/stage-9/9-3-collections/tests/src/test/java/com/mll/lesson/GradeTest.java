package com.mll.lesson;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeTest {
    @Test
    @DisplayName("ToolCall 创建后，再改传入的参数 Map 不影响它")
    void toolCallCopiesArgs() {
        Map<String, String> args = new HashMap<>(Map.of("query", "HashMap"));
        ToolCall call = new ToolCall("search_notes", args);
        int hash = call.hashCode();
        args.put("query", "TreeMap");
        args.put("limit", "5");
        Grade.equal(
                "创建 ToolCall 之后改了传入的 Map，ToolCall 里的参数跟着变了",
                Map.of("query", "HashMap"),
                call.args());
        Grade.check(
                call.hashCode() == hash,
                "创建 ToolCall 之后改了传入的 Map，它的 hashCode 变了，放进 Set 就再也找不到",
                "hashCode 不变",
                "hashCode 变了");
        gradeReadOnly("call.args() 返回的 Map 能被修改", () -> call.args().put("query", "改掉"));
    }

    @Test
    @DisplayName("uniqueCalls 去掉工具名和参数都相同的调用，按首次出现的顺序返回")
    void uniqueCallsKeepsOrder() {
        List<ToolCall> expected = new ArrayList<>();
        for (String id : List.of("n7", "n3", "n9", "n1", "n8", "n2", "n6", "n4")) {
            expected.add(new ToolCall("read_note", Map.of("id", id)));
        }
        // 同名但参数不同、参数相同但工具不同，都不是重复
        expected.add(new ToolCall("delete_note", Map.of("id", "n7")));
        List<ToolCall> calls = new ArrayList<>(expected);
        for (ToolCall call : expected) {
            calls.add(new ToolCall(call.name(), new HashMap<>(call.args())));
        }
        calls.add(1, expected.get(0));
        Grade.equal(
                "9 种工具调用打乱重复后再去重，结果不对",
                gradeLabels(expected),
                gradeLabels(RunStats.uniqueCalls(calls)));
    }

    @Test
    @DisplayName("tokensByModel 按模型累加 token，键按首次出现的顺序")
    void tokensByModelMerges() {
        List<Usage> usages = new ArrayList<>();
        Map<String, Long> expected = new LinkedHashMap<>();
        List<String> models =
                List.of("qwen", "gpt", "claude", "llama", "gemini", "mistral", "glm", "deepseek", "kimi");
        for (int i = 0; i < models.size(); i++) {
            usages.add(new Usage(models.get(i), 100 + i));
            expected.put(models.get(i), 3_000_000_100L + i);
        }
        // 第二遍倒着来：顺序要以第一次出现为准
        for (int i = models.size() - 1; i >= 0; i--) {
            usages.add(new Usage(models.get(i), 3_000_000_000L));
        }
        Map<String, Long> actual = RunStats.tokensByModel(usages);
        Grade.equal("每个模型的 token 总数不对", expected, actual);
        Grade.equal(
                "总数都对，但模型的顺序不是首次出现的顺序",
                models,
                new ArrayList<>(actual.keySet()));
    }

    @Test
    @DisplayName("topModels 按 token 从多到少返回前 limit 个，相同时按名字排序")
    void topModelsSorts() {
        Map<String, Long> tokens = new HashMap<>();
        tokens.put("gpt", 1L);
        tokens.put("claude", 3_000_000_001L);
        tokens.put("gemini", 500L);
        tokens.put("qwen", 500L);
        tokens.put("deepseek", 500L);
        tokens.put("llama", 40L);
        Grade.equal(
                "输入是 " + tokens + "，取前 6 名，结果不对",
                List.of("claude", "deepseek", "gemini", "qwen", "llama", "gpt"),
                RunStats.topModels(tokens, 6));
        Grade.equal(
                "同一份输入只取前 2 名，结果不对",
                List.of("claude", "deepseek"),
                RunStats.topModels(tokens, 2));
    }

    @Test
    @DisplayName("topModels 的 limit 太大时返回全部，为 0 或负数时返回空列表")
    void topModelsClampsLimit() {
        Map<String, Long> tokens = Map.of("gpt", 1L, "claude", 2L);
        for (int limit : List.of(3, 100, Integer.MAX_VALUE, 0, -1)) {
            List<String> models =
                    Grade.doesNotThrow(
                            "两个模型，limit 传 " + limit + " 时抛出了异常",
                            () -> RunStats.topModels(tokens, limit));
            Grade.equal(
                    "两个模型，limit 传 " + limit + " 时结果不对",
                    limit > 0 ? List.of("claude", "gpt") : List.of(),
                    models);
        }
    }

    @Test
    @DisplayName("uniqueCalls、tokensByModel、topModels 返回的集合不能被修改")
    void resultsAreReadOnly() {
        ToolCall call = new ToolCall("read_note", Map.of("id", "n1"));
        List<ToolCall> calls = RunStats.uniqueCalls(List.of(call));
        gradeNotEmpty("uniqueCalls 的结果是空的，没法检查能不能修改", calls);
        gradeReadOnlyList("uniqueCalls", calls, new ToolCall("read_note", Map.of("id", "n2")));
        RunStats.uniqueCalls(List.of(new ToolCall("read_note", Map.of("id", "n3"))));
        Grade.equal(
                "又调用了一次 uniqueCalls，第一次返回的列表跟着变了", List.of(call), new ArrayList<>(calls));

        Map<String, Long> tokens = RunStats.tokensByModel(List.of(new Usage("claude", 1)));
        gradeNotEmpty("tokensByModel 的结果是空的，没法检查能不能修改", tokens.keySet());
        gradeReadOnly("tokensByModel 返回的 Map 能被修改", () -> tokens.put("claude", 0L));
        RunStats.tokensByModel(List.of(new Usage("gpt", 7), new Usage("claude", 5)));
        Grade.equal(
                "又调用了一次 tokensByModel，第一次返回的 Map 跟着变了：两次用了同一个 Map",
                Map.of("claude", 1L),
                new LinkedHashMap<>(tokens));

        List<String> models = RunStats.topModels(Map.of("claude", 1L), 1);
        gradeNotEmpty("topModels 的结果是空的，没法检查能不能修改", models);
        gradeReadOnlyList("topModels", models, "gpt");
        RunStats.topModels(Map.of("gemini", 1L), 1);
        Grade.equal(
                "又调用了一次 topModels，第一次返回的列表跟着变了", List.of("claude"), new ArrayList<>(models));
    }

    @Test
    @DisplayName("removeFinished 从传入的 Map 里删掉所有已结束的运行，返回删掉的个数")
    void removeFinishedInPlace() {
        gradeRemoveFinished(new HashMap<>());
        gradeRemoveFinished(new LinkedHashMap<>());
    }

    private static void gradeRemoveFinished(Map<String, RunStatus> runs) {
        Map<String, RunStatus> left = new HashMap<>();
        RunStatus[] all = RunStatus.values();
        for (int i = 0; i < 24; i++) {
            RunStatus status = all[i % all.length];
            runs.put("run-" + i, status);
            if (!status.isFinished()) left.put("run-" + i, status);
        }
        int removed =
                Grade.doesNotThrow(
                        "24 个运行里有 12 个已结束，清理时抛出了异常", () -> RunStats.removeFinished(runs));
        List<String> finished =
                runs.keySet().stream().filter(id -> runs.get(id).isFinished()).sorted().toList();
        Grade.check(finished.isEmpty(), "清理之后，传入的 Map 里还有已结束的运行", "一个也不剩", finished);
        Grade.equal("清理时把没结束的运行也删掉了，或改了它们的状态", left, runs);
        Grade.equal("返回的个数不对", 12, removed);
        Grade.equal("再清理一次，已经没有可删的了，返回的个数不对", 0, RunStats.removeFinished(runs));
        Grade.equal("再清理一次，不应当删掉别的运行", left, runs);
    }

    @Test
    @DisplayName("SessionCache 放满以后淘汰最久没用过的会话，读和写都算用过")
    void cacheEvicts() {
        SessionCache cache = new SessionCache(3);
        for (String id : List.of("s1", "s2", "s3")) cache.put(new Session(id, "标题 " + id));
        Grade.equal("刚放进去的会话取不出来", new Session("s1", "标题 s1"), cache.get("s1"));
        cache.put(new Session("s4", "标题 s4"));
        Grade.equal(
                "容量 3：放入 s1、s2、s3，读一次 s1，再放入 s4。最久没用过的 s2 应当被淘汰",
                null,
                cache.get("s2"));
        Grade.equal(
                "容量 3：放入 s1、s2、s3，读一次 s1，再放入 s4。s1 刚读过，不应当被淘汰",
                new Session("s1", "标题 s1"),
                cache.get("s1"));
        // 此时从旧到新是 s3、s4、s1；重新写入 s3 之后，最旧的变成 s4
        cache.put(new Session("s3", "新标题"));
        cache.put(new Session("s5", "标题 s5"));
        Grade.equal("重新写入 s3 之后标题没有更新，或 s3 被错误地淘汰了", new Session("s3", "新标题"), cache.get("s3"));
        Grade.equal("重新写入 s3 也算用过，这时应当淘汰 s4", null, cache.get("s4"));
        cache.get("没有的会话");
        Grade.equal("读一个不存在的会话，不应当改变缓存", 3, cache.ids().size());
        for (int capacity : List.of(1, 2, 5)) gradeCapacity(capacity);
        gradeSeparateCaches();
    }

    /** 两个缓存交替写入，各记各的。 */
    private static void gradeSeparateCaches() {
        SessionCache left = new SessionCache(2);
        SessionCache right = new SessionCache(2);
        for (String id : List.of("1", "2")) {
            left.put(new Session("a" + id, "标题"));
            right.put(new Session("b" + id, "标题"));
        }
        String note = "新建两个 SessionCache，一个放 a1、a2，另一个放 b1、b2，会话混在了一起：保存会话的字段不能是 static，每个缓存要有自己的一份";
        Grade.equal(note, List.of("a1", "a2"), left.ids());
        Grade.equal(note, List.of("b1", "b2"), right.ids());
    }

    /** 容量由构造函数的参数决定；放满之前一个都不能少，再放一个只淘汰最旧的。 */
    private static void gradeCapacity(int capacity) {
        SessionCache cache = new SessionCache(capacity);
        List<String> added = new ArrayList<>();
        for (int i = 1; i <= capacity; i++) {
            added.add("s" + i);
            cache.put(new Session("s" + i, "标题 " + i));
        }
        Grade.equal("new SessionCache(" + capacity + ")，正好放满，会话不对", added, cache.ids());
        cache.put(new Session("最新", "标题"));
        added.removeFirst();
        added.add("最新");
        Grade.equal("new SessionCache(" + capacity + ")，放满后再放一个，会话不对", added, cache.ids());
    }

    @Test
    @DisplayName("SessionCache 的 ids 从旧到新返回一份不可变的快照，之后再读写缓存也不影响它")
    void idsIsSnapshot() {
        SessionCache cache = new SessionCache(3);
        for (String id : List.of("s1", "s2", "s3")) cache.put(new Session(id, id));
        cache.get("s1");
        List<String> ids = cache.ids();
        Grade.equal("放入 s1、s2、s3 再读一次 s1，ids 的顺序不对", List.of("s2", "s3", "s1"), ids);
        cache.put(new Session("s4", "s4"));
        Grade.equal("拿到 ids 之后又放入了 s4，先前拿到的那份跟着变了", List.of("s2", "s3", "s1"), ids);
        gradeReadOnlyList("ids", ids, "s9");
        Grade.equal("再取一次 ids，顺序不对", List.of("s3", "s1", "s4"), cache.ids());
        Grade.equal(
                "又调用了一次 ids，先前拿到的那份跟着变了：两次返回的是同一个列表",
                List.of("s2", "s3", "s1"),
                new ArrayList<>(ids));
    }

    private static List<String> gradeLabels(List<ToolCall> calls) {
        return calls.stream().map(call -> call.name() + " " + call.args()).toList();
    }

    private static void gradeNotEmpty(String note, Collection<?> values) {
        Grade.check(!values.isEmpty(), note, "有 1 个元素", "空的");
    }

    /** 能 add 和能 set 是两回事：Arrays.asList 不能增删，却能换掉里面的元素。 */
    private static <T> void gradeReadOnlyList(String method, List<T> list, T other) {
        gradeReadOnly(method + " 返回的列表能用 add 增加元素", () -> list.add(other));
        gradeReadOnly(method + " 返回的列表能用 set 换掉里面的元素", () -> list.set(0, other));
        gradeReadOnly(method + " 返回的列表能用 remove 删掉元素", () -> list.remove(0));
    }

    private static void gradeReadOnly(String note, Grade.Action change) {
        Grade.throwsException(UnsupportedOperationException.class, note, change);
    }
}
