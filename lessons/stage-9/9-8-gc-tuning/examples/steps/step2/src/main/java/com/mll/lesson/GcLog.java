package com.mll.lesson;

import java.util.List;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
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

    // region pauses
    private static final Pattern PAUSE =
            Pattern.compile("Pause (.+) (\\d+)M->(\\d+)M\\((\\d+)M\\) ([\\d.]+)ms$");

    /** 按日志里的顺序取出每次停顿，其他行跳过。 */
    public static List<Pause> pauses(Stream<String> lines) {
        return lines.flatMap(line -> PAUSE.matcher(line.stripTrailing()).results())
                .map(GcLog::toPause)
                .toList();
    }

    private static Pause toPause(MatchResult match) {
        return new Pause(
                match.group(1),
                Integer.parseInt(match.group(2)),
                Integer.parseInt(match.group(3)),
                Integer.parseInt(match.group(4)),
                Double.parseDouble(match.group(5)));
    }

    // endregion pauses

    // region summarize
    /** 次数、Full GC 次数、总共停了多久、最长一次多久。没有停顿时都是 0。 */
    public static Summary summarize(List<Pause> pauses) {
        var millis = pauses.stream().mapToDouble(Pause::millis).summaryStatistics();
        long full = pauses.stream().filter(Pause::full).count();
        double max = pauses.isEmpty() ? 0 : millis.getMax();
        return new Summary(pauses.size(), full, millis.getSum(), max);
    }
    // endregion summarize
}
