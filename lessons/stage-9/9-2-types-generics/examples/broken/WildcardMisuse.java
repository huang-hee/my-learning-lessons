import java.util.List;

class WildcardMisuse {
    interface Event {}

    record Delta(String text) implements Event {}

    record Failed(String code) implements Event {}

    // region code
    static void misuse(List<? extends Event> from, List<? super Failed> to) {
        from.add(new Failed("timeout"));
        Failed first = to.get(0);
        to.add(new Delta("你好"));
    }
    // endregion code
}
