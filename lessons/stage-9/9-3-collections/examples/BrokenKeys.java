import java.util.HashSet;
import java.util.Objects;
import java.util.Set;

/** 键放进去以后又被改了，就再也找不到。 */
public class BrokenKeys {
    // region mutable
    /** equals 和 hashCode 都对，但字段能改。 */
    static class Tag {
        String name;

        Tag(String name) {
            this.name = name;
        }

        @Override
        public boolean equals(Object other) {
            return other instanceof Tag that && name.equals(that.name);
        }

        @Override
        public int hashCode() {
            return Objects.hash(name);
        }
    }
    // endregion mutable

    public static void main(String[] args) {
        // region changed
        Tag tag = new Tag("java");
        Set<Tag> tags = new HashSet<>();
        tags.add(tag);
        tag.name = "Java";
        System.out.println("遍历得到的第一个：" + tags.iterator().next().name);
        System.out.println("contains(tag)：" + tags.contains(tag));
        System.out.println(
                "contains(new Tag(\"java\"))：" + tags.contains(new Tag("java")));
        System.out.println(
                "remove(tag)：" + tags.remove(tag) + "，size 还是 " + tags.size());
        // endregion changed
    }
}
