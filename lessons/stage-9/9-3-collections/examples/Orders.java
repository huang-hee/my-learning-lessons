import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** 同样的数据放进不同的实现，迭代顺序不一样；Java 21 的有序集合接口。 */
public class Orders {
    // region fill
    static void fill(Map<String, Integer> tokens) {
        List<String> models =
                List.of("qwen", "gpt", "claude", "gemini", "llama");
        for (String model : models) {
            tokens.put(model, model.length());
        }
        String type = tokens.getClass().getSimpleName();
        System.out.printf("%-14s %s%n", type, tokens.keySet());
    }
    // endregion fill

    public static void main(String[] args) {
        // region orders
        fill(new HashMap<>());
        fill(new LinkedHashMap<>());
        fill(new TreeMap<>());
        // endregion orders

        // region sequenced
        List<String> queue = new ArrayList<>(List.of("r1", "r2", "r3"));
        LinkedHashSet<String> tags = new LinkedHashSet<>(queue);
        System.out.println(
                "最后一个：" + queue.getLast() + "、" + tags.getLast());

        List<String> newestFirst = queue.reversed();
        queue.add("r4");
        System.out.println("倒过来看：" + newestFirst);
        // endregion sequenced
    }
}
