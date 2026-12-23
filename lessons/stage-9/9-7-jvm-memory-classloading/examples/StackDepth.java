/** 递归到栈放不下为止，看一条线程的栈能放多少个栈帧。 */
public class StackDepth {
    private static int depth;

    // region few
    static void few() {
        depth++;
        few();
    }
    // endregion few

    // region many
    static long many(long a, long b, long c, long d) {
        depth++;
        long e = a + b;
        long f = c + d;
        return e + f + many(b, c, d, e);
    }
    // endregion many

    public static void main(String[] args) {
        // region catch
        try {
            few();
        } catch (StackOverflowError error) {
            System.out.println("没有参数的递归：" + depth + " 层，" + error);
        }
        depth = 0;
        try {
            many(1, 2, 3, 4);
        } catch (StackOverflowError error) {
            System.out.println("有 6 个 long 的递归：" + depth + " 层");
        }
        // endregion catch
        System.out.println("程序还在运行");
    }
}
