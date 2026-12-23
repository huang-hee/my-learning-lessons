import java.util.function.IntSupplier;

public class Cost {
    static final int ROUNDS = 200_000;

    static class Plain extends RuntimeException {
        Plain() {
            super("没找到");
        }
    }

    // region no-trace
    /** 第四个参数 writableStackTrace 传 false：创建时不记录栈轨迹。 */
    static class NoTrace extends RuntimeException {
        NoTrace() {
            super("没找到", null, false, false);
        }
    }
    // endregion no-trace

    public static void main(String[] args) {
        for (int depth : new int[] {10, 100}) {
            System.out.println("调用栈多加 " + depth + " 层：");
            measure("  返回 -1", () -> dive(depth, () -> -1));
            measure("  抛异常，不记录栈轨迹", () -> dive(depth, () -> {
                throw new NoTrace();
            }));
            measure("  抛异常", () -> dive(depth, () -> {
                throw new Plain();
            }));
        }
    }

    static int dive(int depth, IntSupplier action) {
        return depth == 0 ? action.getAsInt() : dive(depth - 1, action);
    }

    static void measure(String label, IntSupplier action) {
        long best = Long.MAX_VALUE;
        long sum = 0;
        // 前几轮 JIT 还没有编译完，取最快的一轮
        for (int round = 0; round < 8; round++) {
            long start = System.nanoTime();
            for (int i = 0; i < ROUNDS; i++) {
                try {
                    sum += action.getAsInt();
                } catch (RuntimeException e) {
                    sum--;
                }
            }
            best = Math.min(best, System.nanoTime() - start);
        }
        if (sum == 0) throw new AssertionError("用到 sum，免得整个循环被优化掉");
        System.out.printf("%s：每次 %d 纳秒%n", label, best / ROUNDS);
    }
}
