import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/** TreeMap 按范围查找；Comparator 的组合和两个坑。 */
public class Sorting {
    // region note
    record Note(String title, int stars) {}
    // endregion note

    public static void main(String[] args) {
        // region tree-map
        TreeMap<Integer, String> plans = new TreeMap<>();
        plans.put(0, "免费版");
        plans.put(100_000, "标准版");
        plans.put(1_000_000, "企业版");
        System.out.println(
                "用了 250000 个 token：" + plans.floorEntry(250_000).getValue());
        System.out.println("不到一百万的档位：" + plans.headMap(1_000_000));
        // endregion tree-map

        // region comparator
        List<Note> notes =
                new ArrayList<>(List.of(
                        new Note("b", 5), new Note("a", 5), new Note("c", 9)));
        Comparator<Note> byStars = Comparator.comparingInt(note -> note.stars());
        notes.sort(byStars.reversed().thenComparing(note -> note.title()));
        System.out.println("星数从多到少，同星按标题：" + notes);
        notes.sort(byStars.thenComparing(note -> note.title()).reversed());
        System.out.println("reversed 写在最后：" + notes);
        // endregion comparator

        // region lost-in-tree
        Set<Note> tree = new TreeSet<>(byStars);
        tree.addAll(notes);
        System.out.println(
                "3 条笔记放进只比星数的 TreeSet，剩 " + tree.size() + " 条");
        System.out.println(
                "contains(没放过的笔记)：" + tree.contains(new Note("没放过", 5)));
        // endregion lost-in-tree

        // region overflow
        int small = -2_000_000_000;
        int big = 2_000_000_000;
        System.out.println("small - big：" + (small - big));
        System.out.println(
                "Integer.compare(small, big)：" + Integer.compare(small, big));
        // endregion overflow

        // region contract
        // 相等时也返回 -1：compare(a, b) 和 compare(b, a) 都说自己更小
        Comparator<Integer> broken = (a, b) -> a < b ? 1 : -1;
        for (int size : List.of(10, 200)) {
            List<Integer> stars = new ArrayList<>();
            for (int i = 0; i < size; i++) stars.add(i * 7 % 5);
            try {
                stars.sort(broken);
                System.out.println(size + " 个元素：没有报错");
            } catch (IllegalArgumentException e) {
                System.out.println(size + " 个元素：" + e.getMessage());
            }
        }
        // endregion contract
    }
}
