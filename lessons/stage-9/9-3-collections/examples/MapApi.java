import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Map 读写的几个常用方法，和取不到时拆箱报的空指针。 */
public class MapApi {
    public static void main(String[] args) {
        // region map-api
        Map<String, Integer> tokens = new HashMap<>();
        tokens.merge("claude", 1200, Integer::sum);
        tokens.merge("claude", 300, Integer::sum);
        System.out.println("merge 两次：" + tokens);
        System.out.println("get 没有的键：" + tokens.get("gpt"));
        System.out.println("getOrDefault：" + tokens.getOrDefault("gpt", 0));

        Map<String, List<String>> messages = new HashMap<>();
        messages.computeIfAbsent("s1", id -> new ArrayList<>()).add("你好");
        messages.computeIfAbsent("s1", id -> new ArrayList<>()).add("在吗");
        System.out.println("computeIfAbsent：" + messages);
        // endregion map-api

        // region unboxing
        try {
            int gpt = tokens.get("gpt");
            System.out.println(gpt);
        } catch (NullPointerException e) {
            String type = e.getClass().getSimpleName();
            System.out.println("int gpt = tokens.get(\"gpt\")：" + type);
        }
        // endregion unboxing
    }
}
