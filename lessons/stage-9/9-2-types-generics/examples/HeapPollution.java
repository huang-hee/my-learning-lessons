import java.util.ArrayList;
import java.util.List;

class HeapPollution {
    // region cast
    static <T> List<T> castTo(List<?> items) {
        return (List<T>) items;
    }
    // endregion cast

    // region checked
    static <T> List<T> select(List<?> items, Class<T> type) {
        List<T> found = new ArrayList<>();
        for (Object item : items) {
            if (type.isInstance(item)) found.add(type.cast(item));
        }
        return found;
    }
    // endregion checked

    public static void main(String[] args) {
        // region use
        List<Object> mixed = List.of("claude", 1200);
        System.out.println(select(mixed, String.class));
        List<String> names = castTo(mixed);
        System.out.println("转换成功，一共 " + names.size() + " 个");
        System.out.println(names);
        for (String name : names) {
            System.out.println(name.length());
        }
        // endregion use
    }
}
