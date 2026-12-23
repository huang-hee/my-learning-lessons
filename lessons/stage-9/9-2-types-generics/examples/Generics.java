import java.util.ArrayList;
import java.util.List;

class Generics {
    // region pair
    record Pair<A, B>(A first, B second) {
        <C> Pair<A, C> withSecond(C other) {
            return new Pair<>(first, other);
        }
    }
    // endregion pair

    // region bound
    static <T extends Comparable<T>> T max(List<T> items) {
        T best = items.get(0);
        for (T item : items) {
            if (item.compareTo(best) > 0) best = item;
        }
        return best;
    }
    // endregion bound

    public static void main(String[] args) {
        // region raw
        System.out.println("① 没有泛型的年代");
        List old = new ArrayList();
        old.add("claude");
        old.add(1200);
        String model = (String) old.get(0);
        System.out.println(model);
        // endregion raw

        // region use
        System.out.println("② 有了泛型");
        Pair<String, Integer> usage = new Pair<>("claude", 1200);
        int tokens = usage.second();
        Pair<String, Boolean> flagged = usage.withSecond(tokens > 1000);
        System.out.println(usage + " " + flagged);
        System.out.println(max(List.of(3, 9, 4))
                + " " + max(List.of("b", "a")));
        // endregion use

        // region boom
        System.out.println("③ 原始类型的错误在这里才出现");
        String second = (String) old.get(1);
        System.out.println(second);
        // endregion boom
    }
}
