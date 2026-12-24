package mll.lessonkit;

import java.lang.management.ManagementFactory;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 内存用完时的说明。堆已经满了，写说明也要用内存，所以先留一块，用的时候放掉。
 *
 * <p>看限时的线程另留一块：它碰到内存不足时练习代码可能还在追加，这时放掉写说明的那一块，会马上被练习代码用完，
 * 轮到写说明时就没有了。
 */
final class Memory {
    private static final String LIMIT = limit();
    private static final String BOUNDED = "占用的内存有上限，不随运行时间一直增长";
    private static volatile byte[] reserve;
    private static volatile byte[] watcherReserve;
    private static volatile boolean exhausted;
    /** 堆用得多时代码在哪里。数据一直留着时，包装异常也要不到内存，抛到外面的错误里就没有练习代码的调用栈了 */
    private static volatile String lastSeen;

    private Memory() {}

    /** 趁堆还有空，把写说明要用的类都加载好。 */
    static void prepare() {
        explain(new OutOfMemoryError("prepare"));
        Threads.isTool(Thread.currentThread());
        exhausted = false;
        refill();
    }

    static OutOfMemoryError in(Throwable thrown) {
        for (Throwable current = thrown; current != null; current = current.getCause()) {
            if (current instanceof OutOfMemoryError error) return error;
        }
        return null;
    }

    static Explain.Result explain(OutOfMemoryError error) {
        exhausted = true;
        release();
        String detail = String.valueOf(error.getMessage());
        String at = Explain.locate(error.getStackTrace());
        return new Explain.Result(
                note(detail), BOUNDED, at != null
                        ? at + "：OutOfMemoryError: " + detail
                        : "OutOfMemoryError: " + detail + (lastSeen == null ? "" : "\n内存快用完时代码运行到 " + lastSeen));
    }

    private static String note(String detail) {
        String note = "内存用完了：判题时 Java 进程的堆上限是 " + LIMIT + "。多半是循环停不下来、一直往集合或字符串里追加，或者不用的数据一直留着没有删";
        if (detail.contains("native thread")) note = "线程开得太多，系统不能再创建了：用线程池限制同时运行的数量";
        if (detail.contains("Metaspace")) note = "内存用完了：放类的元空间满了，代码在不停地生成或加载新的类";
        if (detail.contains("array size")) note = "一次申请的数组太大了，超过了 Java 数组长度的上限：看看长度是怎么算出来的";
        return note;
    }

    /** 堆满到什么都申请不了时用的说明，要趁堆还有空先写好。 */
    static Explain.Result prepared() {
        return new Explain.Result(note("Java heap space"), BOUNDED, "OutOfMemoryError: Java heap space");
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
        return nearlyFull();
    }

    /** 不回收、也不申请内存，堆满时也能用。 */
    static boolean nearlyFull() {
        Runtime runtime = Runtime.getRuntime();
        return runtime.totalMemory() - runtime.freeMemory() > runtime.maxMemory() * 0.8;
    }

    static void watch(Thread thread) {
        Runtime runtime = Runtime.getRuntime();
        if (runtime.totalMemory() - runtime.freeMemory() < runtime.maxMemory() * 0.15) return;
        String at = Explain.locate(thread.getStackTrace());
        if (at != null) lastSeen = at;
    }

    /** 换了一条用例：上一条看到的位置不算，用掉的那两块补上。 */
    static void restart() {
        lastSeen = null;
        refill();
    }

    private static void refill() {
        reserve = keep(reserve, 4 << 20);
        watcherReserve = keep(watcherReserve, 2 << 20);
    }

    /** 上一条占着的还没有放掉时留不出来，这一条就没有，不影响另一块。 */
    private static byte[] keep(byte[] kept, int size) {
        if (kept != null) return kept;
        try {
            return new byte[size];
        } catch (OutOfMemoryError e) {
            return null;
        }
    }

    /** 用例失败时先腾出写说明的内存：找原因的每一步都要申请内存，申请不到会再抛一次，说明就写不成了。 */
    static void makeRoom() {
        if (nearlyFull()) release();
    }

    /**
     * 放掉以后自己回收一次，不等申请不到时再由虚拟机回收：回收太频繁时虚拟机有开销上限，
     * 那次就算收回了内存，也照样抛出 OutOfMemoryError。
     */
    private static void release() {
        if (reserve == null) return;
        reserve = null;
        if (nearlyFull()) System.gc();
    }

    /** 只放掉看限时的线程自己的那一块。 */
    static void releaseWatcher() {
        if (watcherReserve == null) return;
        watcherReserve = null;
        if (nearlyFull()) System.gc();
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
