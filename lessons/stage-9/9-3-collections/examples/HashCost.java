import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.function.IntFunction;

/** hashCode 写得好坏，对查找耗时的影响。 */
public class HashCost {
    // region keys
    /** 不写 hashCode，record 会用全部字段算一个。 */
    record Good(int id) {}

    /** 哈希值全都一样：合法，但所有键挤在一个桶里。 */
    record Same(int id) {
        @Override
        public int hashCode() {
            return 1;
        }
    }

    /** 哈希值全都一样，但能互相比大小。 */
    record SameButOrdered(int id) implements Comparable<SameButOrdered> {
        @Override
        public int hashCode() {
            return 1;
        }

        @Override
        public int compareTo(SameButOrdered other) {
            return Integer.compare(id, other.id);
        }
    }
    // endregion keys

    static volatile int sink;

    // region measure
    /** 把每个键查一遍，返回平均每次查找的纳秒数。 */
    static double round(Map<Object, Integer> map, int size, IntFunction<Object> newKey) {
        int total = 0;
        long start = System.nanoTime();
        for (int i = 0; i < size; i++) total += map.get(newKey.apply(i));
        long spent = System.nanoTime() - start;
        sink = total;
        return spent / (double) size;
    }

    /** 先热身 0.3 秒，再量 15 轮取中位数。 */
    static double lookupNanos(int size, IntFunction<Object> newKey) {
        Map<Object, Integer> map = new HashMap<>();
        for (int i = 0; i < size; i++) map.put(newKey.apply(i), i);
        long warmUntil = System.nanoTime() + 300_000_000;
        while (System.nanoTime() < warmUntil) round(map, size, newKey);
        double[] rounds = new double[15];
        for (int i = 0; i < rounds.length; i++) rounds[i] = round(map, size, newKey);
        Arrays.sort(rounds);
        return rounds[rounds.length / 2];
    }
    // endregion measure

    public static void main(String[] args) {
        System.out.println("   键数   正常    全相同   全相同但能比大小   （每次查找的纳秒数）");
        for (int size : new int[] {500, 1000, 2000, 4000}) {
            System.out.printf(
                    "%7d %6.0f %9.0f %12.0f%n",
                    size,
                    lookupNanos(size, Good::new),
                    lookupNanos(size, Same::new),
                    lookupNanos(size, SameButOrdered::new));
        }
    }
}
