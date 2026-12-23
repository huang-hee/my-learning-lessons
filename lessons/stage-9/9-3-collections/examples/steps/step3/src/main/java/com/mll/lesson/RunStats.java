package com.mll.lesson;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

public final class RunStats {
    private RunStats() {}

    // region unique-calls
    /** 去掉重复的工具调用，按首次出现的顺序返回不可变列表。 */
    public static List<ToolCall> uniqueCalls(List<ToolCall> calls) {
        return List.copyOf(new LinkedHashSet<>(calls));
    }
    // endregion unique-calls

    // region tokens-by-model
    /** 按模型累加 token，键按首次出现的顺序，返回的 Map 不可修改。 */
    public static Map<String, Long> tokensByModel(List<Usage> usages) {
        Map<String, Long> totals = new LinkedHashMap<>();
        for (Usage usage : usages) {
            totals.merge(usage.model(), usage.tokens(), Long::sum);
        }
        return Collections.unmodifiableMap(totals);
    }
    // endregion tokens-by-model

    // region top-models
    /** 按 token 从多到少返回前 limit 个模型，相同时按名字排序。 */
    public static List<String> topModels(Map<String, Long> tokens, int limit) {
        List<String> models = new ArrayList<>(tokens.keySet());
        models.sort(
                Comparator.comparing((String model) -> tokens.get(model))
                        .reversed()
                        .thenComparing(Comparator.naturalOrder()));
        int end = Math.clamp(limit, 0, models.size());
        return List.copyOf(models.subList(0, end));
    }
    // endregion top-models

    // region remove-finished
    /** 从 runs 里删掉已经结束的运行，返回删掉的个数。 */
    public static int removeFinished(Map<String, RunStatus> runs) {
        int before = runs.size();
        runs.values().removeIf(status -> status.isFinished());
        return before - runs.size();
    }
    // endregion remove-finished
}
