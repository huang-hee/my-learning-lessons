import java.util.ConcurrentModificationException;
import java.util.LinkedHashMap;
import java.util.Map;

/** LinkedHashMap 的两种顺序：按插入，按访问。 */
public class AccessOrder {
    static Map<String, Integer> filled(Map<String, Integer> map) {
        map.put("s1", 1);
        map.put("s2", 2);
        map.put("s3", 3);
        return map;
    }

    public static void main(String[] args) {
        // region access
        Map<String, Integer> byInsert = filled(new LinkedHashMap<>());
        Map<String, Integer> byAccess =
                filled(new LinkedHashMap<>(16, 0.75f, true));
        byInsert.get("s1");
        byAccess.get("s1");
        System.out.println("按插入：" + byInsert.keySet());
        System.out.println("按访问：" + byAccess.keySet());
        // endregion access

        // region read-is-write
        try {
            for (String id : byAccess.keySet()) byAccess.get(id);
        } catch (ConcurrentModificationException e) {
            System.out.println("边遍历边 get：" + e.getClass().getSimpleName());
        }
        // endregion read-is-write
    }
}
