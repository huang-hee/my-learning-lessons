import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.IntSupplier;
import java.util.function.Supplier;

/** HashMap、LinkedHashMap、TreeMap：一万个字符串键，放入、查找、遍历各要多久。 */
public class MapCost {
    static volatile int sink;

    /** 先跑 0.3 秒热身，再量 21 遍取中位数，单位毫秒。 */
    static double measure(IntSupplier work) {
        long warmUntil = System.nanoTime() + 300_000_000;
        while (System.nanoTime() < warmUntil) sink = work.getAsInt();
        long[] times = new long[21];
        for (int i = 0; i < times.length; i++) {
            long start = System.nanoTime();
            sink = work.getAsInt();
            times[i] = System.nanoTime() - start;
        }
        Arrays.sort(times);
        return times[times.length / 2] / 1e6;
    }

    // region works
    /** 键的顺序是打乱的，和真实的会话 id 一样。 */
    static String[] keys(int size) {
        String[] keys = new String[size];
        for (int i = 0; i < size; i++) {
            keys[i] = "session-" + (i * 7919L) % size;
        }
        return keys;
    }

    static int putAll(Map<String, Integer> map, String[] keys) {
        for (int i = 0; i < keys.length; i++) map.put(keys[i], i);
        return map.size();
    }

    static int getAll(Map<String, Integer> map, String[] keys) {
        int total = 0;
        for (String key : keys) total += map.get(key);
        return total;
    }

    static int walk(Map<String, Integer> map) {
        int total = 0;
        for (int value : map.values()) total += value;
        return total;
    }
    // endregion works

    static void row(Supplier<Map<String, Integer>> create, String[] keys) {
        Map<String, Integer> map = create.get();
        putAll(map, keys);
        System.out.printf(
                "%-14s %6.3f %8.3f %8.3f%n",
                map.getClass().getSimpleName(),
                measure(() -> putAll(create.get(), keys)),
                measure(() -> getAll(map, keys)),
                measure(() -> walk(map)));
    }

    public static void main(String[] args) {
        String[] keys = keys(10_000);
        System.out.println("                 放入     查找     遍历   一万个键，单位毫秒");
        row(HashMap::new, keys);
        row(LinkedHashMap::new, keys);
        row(TreeMap::new, keys);
    }
}
