import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.LinkedList;
import java.util.List;
import java.util.function.IntSupplier;

/** ArrayList 和 LinkedList 各做同样的事，比一比耗时。 */
public class ListCost {
    // region measure
    /** 把结果存进这里，JIT 就不能认定这段计算没有用而整段删掉。 */
    static volatile int sink;

    /** 先跑 20 遍热身，再量 21 遍取中位数，单位毫秒。 */
    static double measure(IntSupplier work) {
        for (int i = 0; i < 20; i++) sink = work.getAsInt();
        long[] times = new long[21];
        for (int i = 0; i < times.length; i++) {
            long start = System.nanoTime();
            sink = work.getAsInt();
            times[i] = System.nanoTime() - start;
        }
        Arrays.sort(times);
        return times[times.length / 2] / 1e6;
    }
    // endregion measure

    static <C extends Collection<Integer>> C fill(C target, int size) {
        for (int i = 0; i < size; i++) target.add(i);
        return target;
    }

    // region works
    static int sum(List<Integer> list) {
        int total = 0;
        for (int value : list) total += value;
        return total;
    }

    static int sumByIndex(List<Integer> list) {
        int total = 0;
        for (int i = 0; i < list.size(); i++) total += list.get(i);
        return total;
    }

    /** 在正中间插入 1000 个，再删掉。 */
    static int insertMiddle(List<Integer> list) {
        int middle = list.size() / 2;
        for (int i = 0; i < 1000; i++) list.add(middle, i);
        for (int i = 0; i < 1000; i++) list.remove(middle);
        return list.size();
    }

    /** 在最前面插入 1000 个，再删掉。 */
    static int insertFirst(List<Integer> list) {
        for (int i = 0; i < 1000; i++) list.add(0, i);
        for (int i = 0; i < 1000; i++) list.remove(0);
        return list.size();
    }
    // endregion works

    static void row(String name, IntSupplier array, IntSupplier linked) {
        System.out.printf("%8.3f %12.3f   %s%n", measure(array), measure(linked), name);
    }

    public static void main(String[] args) {
        int size = 10_000;
        List<Integer> array = fill(new ArrayList<>(), size);
        List<Integer> linked = fill(new LinkedList<>(), size);
        System.out.println("ArrayList   LinkedList   一万个元素，单位毫秒");
        row(
                "末尾逐个追加一万个",
                () -> fill(new ArrayList<>(), size).size(),
                () -> fill(new LinkedList<>(), size).size());
        row("for-each 求和", () -> sum(array), () -> sum(linked));
        row("按下标求和", () -> sumByIndex(array), () -> sumByIndex(linked));
        row("正中间插入并删除 1000 个", () -> insertMiddle(array), () -> insertMiddle(linked));
        row("最前面插入并删除 1000 个", () -> insertFirst(array), () -> insertFirst(linked));

        ArrayDeque<Integer> deque = fill(new ArrayDeque<>(), size);
        double ms = measure(() -> {
            for (int i = 0; i < 1000; i++) deque.addFirst(i);
            for (int i = 0; i < 1000; i++) deque.removeFirst();
            return deque.size();
        });
        System.out.printf("ArrayDeque 在最前面插入并删除 1000 个：%.3f%n", ms);
    }
}
