import java.util.Random;
import java.util.function.LongSupplier;

/** 100 个事件同时失败，重试分别落在第几秒。运行：java examples/Jitter.java */
public class Jitter {
    // #region count
    /** 一格代表两个事件。 */
    static void show(String name, LongSupplier wait) {
        int[] perSecond = new int[30];
        for (int event = 0; event < 100; event++) {
            perSecond[(int) wait.getAsLong()]++;
        }
        System.out.println(name);
        for (int second = 0; second < perSecond.length; second++) {
            if (perSecond[second] > 0) {
                System.out.printf("  第 %2d 秒 %3d 个 %s%n", second, perSecond[second], "█".repeat((perSecond[second] + 1) / 2));
            }
        }
    }
    // #endregion count

    public static void main(String[] args) {
        // 固定种子，每次运行的结果一样
        var random = new Random(7);
        // #region two
        show("固定等 10 秒", () -> 10);
        show("等 10 秒，再随机加 0～10 秒", () -> 10 + (long) (random.nextDouble() * 10));
        // #endregion two
    }
}
