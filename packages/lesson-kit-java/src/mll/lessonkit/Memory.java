package mll.lessonkit;

import java.lang.management.ManagementFactory;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 内存用完时的说明。堆已经满了，写说明也要用内存，所以先留一块，用的时候放掉。 */
final class Memory {
    private static final String LIMIT = limit();
    private static byte[] reserve = new byte[4 << 20];
    private static volatile boolean exhausted;
    /** 堆用得多时代码在哪里。数据一直留着时，包装异常也要不到内存，抛到外面的错误里就没有练习代码的调用栈了 */
    private static volatile String lastSeen;

    private Memory() {}

    /** 趁堆还有空，把写说明要用的类都加载好。 */
    static void prepare() {
        explain(new OutOfMemoryError("prepare"));
        exhausted = false;
        reserve = new byte[4 << 20];
    }

    static OutOfMemoryError in(Throwable thrown) {
        for (Throwable current = thrown; current != null; current = current.getCause()) {
            if (current instanceof OutOfMemoryError error) return error;
        }
        return null;
    }

    static Explain.Result explain(OutOfMemoryError error) {
        exhausted = true;
        reserve = null;
        String detail = String.valueOf(error.getMessage());
        String note = "内存用完了：判题时 Java 进程的堆上限是 " + LIMIT + "。多半是循环停不下来、一直往集合或字符串里追加，或者不用的数据一直留着没有删";
        if (detail.contains("native thread")) note = "线程开得太多，系统不能再创建了：用线程池限制同时运行的数量";
        if (detail.contains("Metaspace")) note = "内存用完了：放类的元空间满了，代码在不停地生成或加载新的类";
        if (detail.contains("array size")) note = "一次申请的数组太大了，超过了 Java 数组长度的上限：看看长度是怎么算出来的";
        String at = Explain.locate(error.getStackTrace());
        return new Explain.Result(
                note, "占用的内存有上限，不随运行时间一直增长", at != null
                        ? at + "：OutOfMemoryError: " + detail
                        : "OutOfMemoryError: " + detail + (lastSeen == null ? "" : "\n内存快用完时代码运行到 " + lastSeen));
    }

    /** 调用栈说不清是谁用掉的，如超时的时候堆已经满了。 */
    static Explain.Result explainFull(String where) {
        Explain.Result result = explain(new OutOfMemoryError("Java heap space"));
        return new Explain.Result(result.message(), result.expected(), "堆已经满了（OutOfMemoryError）。这时代码停在：\n" + where);
    }

    /** 内存不足发生过，而且数据还留着：同一个进程里后面的用例都会失败，要换一个进程。 */
    static boolean stillExhausted() {
        return exhausted && full();
    }

    /** 异常不是从练习代码里抛出来的，而堆已经满了：真正的原因是内存。 */
    static boolean hides(Throwable failure) {
        if (failure == null || failure instanceof GradeFailure || failure instanceof AssertionError) return false;
        for (Throwable current = failure; current != null; current = current.getCause()) {
            if (Explain.locate(current.getStackTrace()) != null) return false;
        }
        return full();
    }

    static boolean full() {
        System.gc();
        Runtime runtime = Runtime.getRuntime();
        return runtime.totalMemory() - runtime.freeMemory() > runtime.maxMemory() * 0.8;
    }

    static void watch(Thread thread) {
        Runtime runtime = Runtime.getRuntime();
        if (runtime.totalMemory() - runtime.freeMemory() < runtime.maxMemory() * 0.15) return;
        String at = Explain.locate(thread.getStackTrace());
        if (at != null) lastSeen = at;
    }

    static void forget() {
        lastSeen = null;
    }

    static void release() {
        reserve = null;
    }

    private static String limit() {
        String megabytes = String.valueOf(Runtime.getRuntime().maxMemory() >> 20);
        // 有的回收器报告的比 -Xmx 小一点。写了几次时最后一次生效
        for (String argument : ManagementFactory.getRuntimeMXBean().getInputArguments()) {
            Matcher heap = Pattern.compile("-Xmx(\\d+)m").matcher(argument);
            if (heap.matches()) megabytes = heap.group(1);
        }
        return megabytes + " MB";
    }
}
