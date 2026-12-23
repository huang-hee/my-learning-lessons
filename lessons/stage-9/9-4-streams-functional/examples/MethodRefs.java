import java.util.ArrayList;
import java.util.List;
import java.util.function.BiPredicate;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.function.Supplier;

/** 方法引用的四种形式，和各自等价的 Lambda。 */
public class MethodRefs {
    public static void main(String[] args) {
        // region four
        // 1. 类名::静态方法        text -> Integer.parseInt(text)
        Function<String, Integer> parse = Integer::parseInt;
        // 2. 对象::实例方法        text -> allowed.contains(text)
        List<String> allowed = List.of("search_notes", "read_note");
        Predicate<String> isAllowed = allowed::contains;
        // 3. 类名::实例方法        (a, b) -> a.equalsIgnoreCase(b)
        //    第一个参数当接收者
        BiPredicate<String, String> same = String::equalsIgnoreCase;
        // 4. 类名::new            () -> new ArrayList<>()
        Supplier<List<String>> newList = ArrayList::new;
        // endregion four

        System.out.println(parse.apply("42") + 1);
        System.out.println(isAllowed.test("delete_note"));
        System.out.println(same.test("GPT", "gpt"));
        System.out.println(newList.get());
    }
}
