import java.util.ArrayList;
import java.util.List;

class Invariant {
    interface Event {}

    record Delta(String text) implements Event {}

    record Failed(String code) implements Event {}

    static void print(List<Event> events) {}

    public static void main(String[] args) {
        // region code
        List<Delta> deltas = new ArrayList<>();
        List<Event> events = deltas;
        events.add(new Failed("timeout"));
        Delta first = deltas.get(0);
        // endregion code
    }
}
