import java.lang.management.ManagementFactory;

/** 同一段代码，量每次调用在堆上分配了多少字节。 */
public class Escape {
    // region points
    record Point(int x, int y) {}

    static Point kept;

    static int stays(int i) {
        Point point = new Point(i, i + 1);
        return point.x() + point.y();
    }

    static int leaves(int i) {
        Point point = new Point(i, i + 1);
        kept = point;
        return point.x() + point.y();
    }
    // endregion points

    interface Work {
        int run(int i);
    }

    // region measure
    static long bytesPerCall(Work work) {
        var threads = (com.sun.management.ThreadMXBean) ManagementFactory.getThreadMXBean();
        int calls = 1_000_000;
        long before = threads.getCurrentThreadAllocatedBytes();
        int sum = 0;
        for (int i = 0; i < calls; i++) sum += work.run(i);
        long bytes = threads.getCurrentThreadAllocatedBytes() - before;
        if (sum == 42) System.out.println("别让 JIT 把整个循环删掉");
        return bytes / calls;
    }
    // endregion measure

    public static void main(String[] args) {
        for (int round = 1; round <= 3; round++) {
            System.out.println(
                    "第 " + round + " 轮：没有逃逸 " + bytesPerCall(Escape::stays)
                            + " 字节，逃逸 " + bytesPerCall(Escape::leaves) + " 字节");
        }
    }
}
