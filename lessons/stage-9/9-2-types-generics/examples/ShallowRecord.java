import java.util.ArrayList;
import java.util.List;

class ShallowRecord {
    // region records
    record Shared(String id, List<String> tags) {}

    record Copied(String id, List<String> tags) {
        Copied {
            tags = List.copyOf(tags);
        }
    }
    // endregion records

    public static void main(String[] args) {
        // region use
        List<String> tags = new ArrayList<>(List.of("差旅"));
        Shared shared = new Shared("n1", tags);
        Copied copied = new Copied("n1", tags);
        tags.add("后来加的");
        System.out.println(shared);
        System.out.println(copied);
        copied.tags().add("从里面改");
        // endregion use
    }
}
