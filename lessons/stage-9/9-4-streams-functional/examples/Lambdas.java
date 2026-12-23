import java.util.function.BiFunction;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.function.Supplier;
import java.util.function.UnaryOperator;

/** Lambda 要有一个接口来接；常用的函数式接口。 */
public class Lambdas {
    // region custom
    /** 只有一个抽象方法的接口，就能用 Lambda 实现。 */
    @FunctionalInterface
    interface Tool {
        String run(String args);
    }
    // endregion custom

    public static void main(String[] args) {
        // region same-lambda
        Tool shout = text -> text.toUpperCase();
        Function<String, String> upper = text -> text.toUpperCase();
        System.out.println(shout.run("hello") + " " + upper.apply("hello"));
        // endregion same-lambda

        // region common
        Function<String, Integer> length = text -> text.length();
        BiFunction<Integer, Integer, Integer> add = (a, b) -> a + b;
        UnaryOperator<String> trim = text -> text.strip();
        Predicate<String> blank = text -> text.isBlank();
        Supplier<String> newId = () -> "run-" + System.nanoTime() % 1000;
        Consumer<String> print = text -> System.out.println("收到：" + text);

        System.out.println(length.apply("Lambda") + " " + add.apply(2, 3));
        System.out.println(trim.apply("  两边有空格  ") + " " + blank.test("  "));
        print.accept("你好");
        System.out.println(newId.get().startsWith("run-"));
        // endregion common

        // region compose
        Function<String, Integer> trimmedLength = trim.andThen(length);
        Predicate<String> useful = blank.negate().and(text -> text.length() < 10);
        System.out.println(
                trimmedLength.apply("  abc  ") + " " + useful.test("短句"));
        // endregion compose
    }
}
