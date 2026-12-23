import java.util.concurrent.BrokenBarrierException;
import java.util.concurrent.CyclicBarrier;

/** 两个线程各写一个变量、再读对方的变量，看会不会两边都读到旧值。 */
public class Reordering {
    static final int ROUNDS = 200_000;

    // region plain
    static class Plain {
        int x;
        int y;
    }

    static class Volatile {
        volatile int x;
        volatile int y;
    }
    // endregion plain

    /** 两个线程对齐后一起执行一批，每一轮用自己的一对变量。 */
    static int bothZero(Runnable a, Runnable b, int[] seenY, int[] seenX) throws Exception {
        CyclicBarrier start = new CyclicBarrier(2);
        Thread first = new Thread(() -> align(start, a));
        Thread second = new Thread(() -> align(start, b));
        first.start();
        second.start();
        first.join();
        second.join();
        int count = 0;
        for (int i = 0; i < ROUNDS; i++) if (seenY[i] == 0 && seenX[i] == 0) count++;
        return count;
    }

    static void align(CyclicBarrier start, Runnable work) {
        try {
            start.await();
        } catch (InterruptedException | BrokenBarrierException e) {
            throw new IllegalStateException(e);
        }
        work.run();
    }

    static int plainTrial() throws Exception {
        Plain[] rounds = new Plain[ROUNDS];
        for (int i = 0; i < ROUNDS; i++) rounds[i] = new Plain();
        int[] seenY = new int[ROUNDS];
        int[] seenX = new int[ROUNDS];
        // region threads
        Runnable a = () -> {
            for (int i = 0; i < ROUNDS; i++) {
                rounds[i].x = 1;
                seenY[i] = rounds[i].y;
            }
        };
        Runnable b = () -> {
            for (int i = 0; i < ROUNDS; i++) {
                rounds[i].y = 1;
                seenX[i] = rounds[i].x;
            }
        };
        // endregion threads
        return bothZero(a, b, seenY, seenX);
    }

    static int volatileTrial() throws Exception {
        Volatile[] rounds = new Volatile[ROUNDS];
        for (int i = 0; i < ROUNDS; i++) rounds[i] = new Volatile();
        int[] seenY = new int[ROUNDS];
        int[] seenX = new int[ROUNDS];
        Runnable a = () -> {
            for (int i = 0; i < ROUNDS; i++) {
                rounds[i].x = 1;
                seenY[i] = rounds[i].y;
            }
        };
        Runnable b = () -> {
            for (int i = 0; i < ROUNDS; i++) {
                rounds[i].y = 1;
                seenX[i] = rounds[i].x;
            }
        };
        return bothZero(a, b, seenY, seenX);
    }

    public static void main(String[] args) throws Exception {
        int plain = 0;
        int guarded = 0;
        for (int i = 0; i < 20; i++) {
            plain += plainTrial();
            guarded += volatileTrial();
        }
        System.out.println("一共 " + 20 * ROUNDS + " 轮");
        System.out.println("普通字段，两边都读到 0：" + plain + " 轮");
        System.out.println("volatile 字段，两边都读到 0：" + guarded + " 轮");
    }
}
