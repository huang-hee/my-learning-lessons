import java.util.ArrayList;
import java.util.List;

/** 一百万个数字，两种存法各占多少堆。 */
public class Boxed {
    // region used
    static long usedAfterGc() {
        System.gc();
        Runtime runtime = Runtime.getRuntime();
        return runtime.totalMemory() - runtime.freeMemory();
    }
    // endregion used

    public static void main(String[] args) {
        usedAfterGc();
        // region compare
        long start = usedAfterGc();
        int[] plain = new int[1_000_000];
        long afterArray = usedAfterGc();
        List<Integer> boxed = new ArrayList<>(1_000_000);
        for (int i = 0; i < 1_000_000; i++) boxed.add(i);
        long afterList = usedAfterGc();
        // endregion compare
        System.out.printf("int[]：%.1f MB%n", (afterArray - start) / 1e6);
        System.out.printf("ArrayList<Integer>：%.1f MB%n", (afterList - afterArray) / 1e6);
        System.out.println(plain.length + boxed.size());
    }
}
