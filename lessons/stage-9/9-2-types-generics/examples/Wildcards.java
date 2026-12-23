import java.util.ArrayList;
import java.util.List;

class Wildcards {
    interface Event {}

    record Delta(String text) implements Event {}

    record Failed(String code) implements Event {}

    // region extends
    static int countFailed(List<? extends Event> events) {
        int count = 0;
        for (Event event : events) {
            if (event instanceof Failed) count++;
        }
        return count;
    }
    // endregion extends

    // region super
    static void addFailed(List<? super Failed> to) {
        to.add(new Failed("timeout"));
        Object first = to.get(0);
        System.out.println("读出来只知道是 Object：" + first);
    }
    // endregion super

    // region copy
    static <T> void copyAll(List<? extends T> from, List<? super T> to) {
        for (T item : from) {
            to.add(item);
        }
    }
    // endregion copy

    public static void main(String[] args) {
        // region use
        List<Failed> failures = new ArrayList<>(
                List.of(new Failed("llm_error")));
        List<Event> events = new ArrayList<>(List.of(new Delta("你好")));
        List<Object> objects = new ArrayList<>();

        System.out.println(countFailed(failures) + " " + countFailed(events));
        addFailed(failures);
        addFailed(events);
        addFailed(objects);
        copyAll(failures, events);
        copyAll(events, objects);
        System.out.println(events.size() + " " + objects.size());
        // endregion use
    }
}
