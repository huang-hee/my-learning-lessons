/** 静态字段先有零值，再按源码顺序赋值。 */
public class Preparation {
    // region order
    static class Registry {
        static final Registry INSTANCE = new Registry();
        static int size = 10;
        final int seen;

        Registry() {
            seen = size;
            size = 99;
        }
    }
    // endregion order

    // region broken
    static class Settings {
        static final int PORT = Integer.parseInt("八千");
    }
    // endregion broken

    public static void main(String[] args) {
        // region print
        System.out.println("构造时看到的 size：" + Registry.INSTANCE.seen);
        System.out.println("最后的 size：" + Registry.size);
        // endregion print
        // region retry
        for (int i = 1; i <= 2; i++) {
            try {
                System.out.println(Settings.PORT);
            } catch (Throwable error) {
                System.out.println("第 " + i + " 次：" + error);
                System.out.println("  原因：" + error.getCause());
            }
        }
        // endregion retry
    }
}
