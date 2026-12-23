import java.lang.reflect.Field;
import java.util.HashMap;
import java.util.Map;

/** 看 HashMap 里面的桶。要加 --add-opens，见课文。 */
public class Buckets {
    // region index
    /** 和 HashMap 源码里的算法一样：高 16 位混进低位，再取低几位当下标。 */
    static int bucketOf(Object key, int tableLength) {
        int h = key.hashCode();
        int hash = h ^ (h >>> 16);
        return hash & (tableLength - 1);
    }
    // endregion index

    static Object[] table(HashMap<?, ?> map) throws Exception {
        Field field = HashMap.class.getDeclaredField("table");
        field.setAccessible(true);
        return (Object[]) field.get(map);
    }

    static int length(HashMap<?, ?> map) throws Exception {
        Object[] table = table(map);
        return table == null ? 0 : table.length;
    }

    /** 逐个桶打印里面的键，空桶不打印。 */
    static void dump(HashMap<?, ?> map) throws Exception {
        Object[] table = table(map);
        System.out.println(map.size() + " 个键，" + table.length + " 个桶：");
        for (int i = 0; i < table.length; i++) {
            StringBuilder line = new StringBuilder();
            for (Object node = table[i]; node != null; node = next(node)) {
                line.append(line.isEmpty() ? "" : " -> ").append(((Map.Entry<?, ?>) node).getKey());
            }
            if (!line.isEmpty()) System.out.println("  桶 " + i + "：" + line);
        }
    }

    static Object next(Object node) throws Exception {
        Class<?> type = Class.forName("java.util.HashMap$Node");
        Field field = type.getDeclaredField("next");
        field.setAccessible(true);
        return field.get(node);
    }

    // region same-hash
    /** 哈希值由外面指定的键，用来把很多键挤进同一个桶。 */
    record Key(int id, int hash) {
        @Override
        public int hashCode() {
            return hash;
        }
    }
    // endregion same-hash

    public static void main(String[] args) throws Exception {
        // region resize
        HashMap<String, Integer> tokens = new HashMap<>();
        System.out.println("刚创建：" + length(tokens) + " 个桶");
        for (int i = 1; i <= 12; i++) tokens.put("r" + i, i);
        dump(tokens);
        tokens.put("r13", 13);
        dump(tokens);
        for (String key : new String[] {"r1", "r5"}) {
            int before = bucketOf(key, 16);
            int after = bucketOf(key, 32);
            System.out.println(
                    key + "：16 个桶时在 " + before + "，32 个桶时在 " + after);
        }
        // endregion resize

        // region presize
        HashMap<Integer, Integer> small = new HashMap<>(1000);
        HashMap<Integer, Integer> enough = HashMap.newHashMap(1000);
        small.put(0, 0);
        enough.put(0, 0);
        System.out.println("new HashMap<>(1000)：" + length(small) + " 个桶");
        System.out.println(
                "HashMap.newHashMap(1000)：" + length(enough) + " 个桶");
        // endregion presize

        // region treeify
        HashMap<Key, Integer> crowded = new HashMap<>();
        for (int i = 1; i <= 11; i++) {
            crowded.put(new Key(i, 7), i);
            Object first = table(crowded)[bucketOf(new Key(0, 7), length(crowded))];
            String kind = first.getClass().getSimpleName();
            System.out.println(i + " 个键挤在一个桶里：" + length(crowded) + " 个桶，节点类型 " + kind);
        }
        // endregion treeify
    }
}
