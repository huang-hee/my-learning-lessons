import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

class Variance {
    interface Event {}

    record Delta(String text) implements Event {}

    record Failed(String code) implements Event {}

    public static void main(String[] args) {
        // region covariant
        List<Delta> deltas = new ArrayList<>(List.of(new Delta("你好")));
        List<? extends Event> readable = deltas;
        Event first = readable.get(0);
        System.out.println("读到 " + first);
        // endregion covariant

        // region contravariant
        Consumer<Event> log = event -> System.out.println("记录 " + event);
        Consumer<? super Failed> onFailed = log;
        onFailed.accept(new Failed("timeout"));
        // endregion contravariant
    }
}
