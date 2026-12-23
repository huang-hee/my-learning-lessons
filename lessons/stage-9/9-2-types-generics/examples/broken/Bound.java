import java.util.List;

class Bound {
    record Usage(int tokens) {}

    static <T extends Comparable<T>> T max(List<T> items) {
        return items.get(0);
    }

    static <T> int total(T item) {
        return item.tokens();
    }

    public static void main(String[] args) {
        // region code
        List<String> names = List.of("claude");
        names.add(1200);
        List<int> tokens = null;
        max(List.of(new Usage(1)));
        // endregion code
    }
}
