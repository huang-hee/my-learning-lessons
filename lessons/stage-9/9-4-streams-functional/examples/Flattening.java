import java.util.Arrays;
import java.util.List;
import java.util.stream.IntStream;

/** 一变多，和基本类型流。 */
public class Flattening {
    // region message
    record Message(String role, List<String> tools) {}
    // endregion message

    public static void main(String[] args) {
        // region flat-map
        List<Message> messages =
                List.of(
                        new Message("user", List.of()),
                        new Message(
                                "assistant", List.of("search_notes", "read_note")),
                        new Message("assistant", List.of("read_note")));
        System.out.println(
                "map：" + messages.stream().map(Message::tools).toList());
        System.out.println(
                "flatMap："
                        + messages.stream()
                                .flatMap(message -> message.tools().stream())
                                .toList());
        // endregion flat-map

        // region map-multi
        List<String> labels =
                messages.stream()
                        .<String>mapMulti(
                                (message, emit) -> {
                                    for (String tool : message.tools()) {
                                        emit.accept(message.role() + ":" + tool);
                                    }
                                })
                        .toList();
        System.out.println("mapMulti：" + labels);
        // endregion map-multi

        // region primitive
        System.out.println("range：" + IntStream.range(0, 5).sum());
        System.out.println(
                "平均：" + IntStream.of(1, 2, 4).average().getAsDouble());
        System.out.println("空流的平均：" + IntStream.empty().average());
        int[] big = {2_000_000_000, 2_000_000_000};
        System.out.println("int 求和溢出：" + Arrays.stream(big).sum());
        System.out.println(
                "先转 long：" + Arrays.stream(big).asLongStream().sum());
        // endregion primitive
    }
}
