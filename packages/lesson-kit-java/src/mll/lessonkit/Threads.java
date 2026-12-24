package mll.lessonkit;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadInfo;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 说明线程停在练习代码的哪一行、在等什么。 */
final class Threads {
    private Threads() {}

    static String describeStuck(Thread main) {
        long[] deadlocked = ManagementFactory.getThreadMXBean().findDeadlockedThreads();
        if (deadlocked != null) {
            List<String> lines = new ArrayList<>();
            for (ThreadInfo info :
                    ManagementFactory.getThreadMXBean().getThreadInfo(deadlocked, Integer.MAX_VALUE)) {
                if (info == null) continue;
                String at = Explain.locate(info.getStackTrace());
                lines.add(
                        "线程 " + info.getThreadName() + " 停在 " + (at == null ? "练习代码之外" : at)
                                + "，在等线程 " + info.getLockOwnerName() + " 手里的锁");
            }
            return "发现死锁，几个线程互相等对方的锁：\n" + String.join("\n", lines);
        }
        Map<Thread, StackTraceElement[]> all = Thread.getAllStackTraces();
        Set<String> lines = new LinkedHashSet<>();
        String at = Explain.locate(main.getStackTrace());
        if (at != null) lines.add(at + "：" + waiting(main.getState(), main.getStackTrace()));
        // 用例自己在等别的线程的结果时，真正卡住的在别的线程里
        for (Map.Entry<Thread, StackTraceElement[]> entry : all.entrySet()) {
            if (entry.getKey() == main) continue;
            String other = Explain.locate(entry.getValue());
            if (other != null && lines.size() < 5) {
                lines.add(other + "：" + waiting(entry.getKey().getState(), entry.getValue()));
            }
        }
        return lines.isEmpty()
                ? "没有停在练习代码里，判题在等练习代码应当给出的结果"
                : "停在：\n" + String.join("\n", lines);
    }

    static List<Thread> startedSince(Set<Thread> before) {
        return Thread.getAllStackTraces().keySet().stream()
                .filter(thread -> thread.isAlive() && !before.contains(thread))
                .filter(thread -> !thread.getName().startsWith("ForkJoinPool.commonPool-"))
                .filter(thread -> !isInternal(thread))
                .toList();
    }

    /**
     * 判题工具、JDK 自己的线程，里面没有练习代码。Grade.within 的线程运行的是练习代码，不算。
     * 堆满时也要能判断，所以不看调用栈，那要申请内存。
     */
    static boolean isTool(Thread thread) {
        String name = thread.getName();
        return name.startsWith("surefire-")
                || name.equals("lessonkit-watch")
                || name.equals("lessonkit-exit")
                || !thread.isVirtual() && isInternal(thread);
    }

    private static boolean isInternal(Thread thread) {
        ThreadGroup group = thread.getThreadGroup();
        return group == null || group.getName().equals("system") || group.getName().equals("InnocuousThreadGroup");
    }

    private static String waiting(Thread.State state, StackTraceElement[] stack) {
        if (state == Thread.State.BLOCKED) return "在等 synchronized 的锁，锁一直没有释放";
        if (state == Thread.State.RUNNABLE) {
            return calls(stack, "sun.nio.ch", "java.net.SocketInputStream", "java.net.Socket")
                    ? "在等网络的数据"
                    : "一直在运行，可能是死循环";
        }
        if (calls(stack, "java.lang.Thread.sleep")) return "在 Thread.sleep 里等";
        if (calls(stack, "java.util.concurrent.CountDownLatch")) return "在等 CountDownLatch 减到 0";
        if (calls(stack, "java.util.concurrent.locks.ReentrantLock", "java.util.concurrent.locks.ReentrantReadWriteLock")) {
            return "在等锁，锁一直没有释放";
        }
        if (calls(stack, "java.util.concurrent.FutureTask.get", "java.util.concurrent.CompletableFuture")) {
            return "在等异步任务的结果";
        }
        if (calls(stack, "java.util.concurrent.Semaphore")) return "在等 Semaphore 的许可";
        if (calls(stack, "java.lang.Thread.join")) return "在等另一个线程结束";
        if (calls(stack, "BlockingQueue", "BlockingDeque", "SynchronousQueue")) return "在等队列里的数据或空位";
        if (calls(stack, "java.lang.Object.wait")) return "在 wait 里等，没有人调用 notify";
        return "在等待，没有人唤醒它";
    }

    private static boolean calls(StackTraceElement[] stack, String... names) {
        for (StackTraceElement frame : stack) {
            String call = frame.getClassName() + "." + frame.getMethodName();
            for (String name : names) {
                if (call.contains(name)) return true;
            }
        }
        return false;
    }
}
