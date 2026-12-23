import java.util.concurrent.atomic.AtomicBoolean;

/** 两个载体线程都被死算的任务占住时，第三个虚拟线程什么时候轮到。 */
public class BusyCarriers {
    public static void main(String[] args) throws Exception {
        for (boolean virtual : new boolean[] {true, false}) {
            Thread.Builder builder = virtual ? Thread.ofVirtual() : Thread.ofPlatform();
            // region busy
            AtomicBoolean stop = new AtomicBoolean();
            for (int i = 0; i < 2; i++) {
                builder.start(() -> {
                    while (!stop.get()) {} // 一直算，不等任何东西
                });
            }
            long begin = System.nanoTime();
            Thread light = builder.start(() -> report(virtual, begin));
            // endregion busy
            light.join(1000);
            stop.set(true);
            light.join();
        }
    }

    static void report(boolean virtual, long begin) {
        System.out.println(
                (virtual ? "虚拟线程" : "平台线程") + "：轻活等了 "
                        + (System.nanoTime() - begin) / 1_000_000 + " 毫秒才开始");
    }
}
