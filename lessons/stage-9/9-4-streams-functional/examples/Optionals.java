import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;

/** Optional 的取值方式，和 orElse、orElseGet 的差别。 */
public class Optionals {
    record Session(String id, String owner) {}

    static final Map<String, Session> SESSIONS =
            Map.of("s1", new Session("s1", "ada"), "s2", new Session("s2", null));

    // region find
    /** 找不到会话，或者会话没有主人，都得到空的 Optional。 */
    static Optional<String> ownerOf(String id) {
        return Optional.ofNullable(SESSIONS.get(id)).map(Session::owner);
    }
    // endregion find

    static String loadDefault() {
        System.out.println("  去数据库查了默认用户");
        return "guest";
    }

    public static void main(String[] args) {
        // region use
        for (String id : List.of("s1", "s2", "s9")) {
            String owner = ownerOf(id).map(String::toUpperCase).orElse("没有");
            System.out.println(id + " 的主人：" + owner);
        }
        ownerOf("s1").ifPresentOrElse(
                owner -> System.out.println("通知 " + owner),
                () -> System.out.println("没有人可以通知"));
        // endregion use

        // region or-else
        System.out.println("orElse：");
        System.out.println("  " + ownerOf("s1").orElse(loadDefault()));
        System.out.println("orElseGet：");
        System.out.println("  " + ownerOf("s1").orElseGet(() -> loadDefault()));
        // endregion or-else

        // region throwing
        try {
            ownerOf("s9").get();
        } catch (NoSuchElementException e) {
            System.out.println("get：" + e.getMessage());
        }
        try {
            ownerOf("s9")
                    .orElseThrow(() -> new IllegalArgumentException("没有会话 s9"));
        } catch (IllegalArgumentException e) {
            System.out.println("orElseThrow：" + e.getMessage());
        }
        // endregion throwing
    }
}
