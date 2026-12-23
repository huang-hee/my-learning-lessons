package com.mll.lesson;

import java.util.List;
import java.util.stream.Stream;

/** 读 GC 日志（-Xlog:gc 或 -Xlog:gc* 的输出），只关心让程序停下来的那些行。 */
public final class GcLog {
    private GcLog() {}

    /** 一次停顿。kind 是 Pause 后面、大小前面的那段文字，例如 Young (Normal) (G1 Evacuation Pause)。 */
    public record Pause(String kind, int beforeMb, int afterMb, int heapMb, double millis) {
        public boolean full() {
            return kind.startsWith("Full");
        }
    }

    /** 整份日志的汇总。 */
    public record Summary(long pauses, long fullPauses, double totalMillis, double maxMillis) {}

    /** 按日志里的顺序取出每次停顿，其他行跳过。 */
    public static List<Pause> pauses(Stream<String> lines) {
        // TODO 第 1 步
        return List.of();
    }

    /** 次数、Full GC 次数、总共停了多久、最长一次多久。没有停顿时都是 0。 */
    public static Summary summarize(List<Pause> pauses) {
        // TODO 第 1 步
        return null;
    }
}
