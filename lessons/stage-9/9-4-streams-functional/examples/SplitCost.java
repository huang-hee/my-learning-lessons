import java.io.BufferedReader;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedList;
import java.util.List;
import java.util.Spliterator;
import java.util.function.Supplier;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;

/** 同样的二十万行，从不同的地方来：第一刀切在哪，并行快多少。 */
public class SplitCost {
    static volatile long sink;

    /** 打开一个流。用完要关，打开文件会抛受检异常。 */
    interface Source {
        Stream<String> open() throws IOException;
    }

    // region split
    /** 切一刀，数一数前一半分到多少行。 */
    static long firstPart(Source source) throws IOException {
        try (Stream<String> lines = source.open()) {
            Spliterator<String> front =
                    lines.parallel().spliterator().trySplit();
            if (front == null) return 0;
            return StreamSupport.stream(front, false).count();
        }
    }
    // endregion split

    // region works
    /** 每行只做一点点事：看它是不是错误。 */
    static long light(Stream<String> lines) {
        return lines.filter(line -> line.startsWith("ERROR")).count();
    }

    /** 每行要算一阵：把每个字符算四十遍。 */
    static long heavy(Stream<String> lines) {
        return lines.mapToLong(line -> {
            long hash = 7;
            for (int round = 0; round < 40; round++) {
                for (int i = 0; i < line.length(); i++) {
                    hash = hash * 31 + line.charAt(i);
                }
            }
            return hash;
        }).sum();
    }
    // endregion works

    interface Work {
        long run(Stream<String> lines);
    }

    /** 先热身 0.5 秒，再量 15 遍取中位数，单位毫秒。 */
    static double measure(Source source, Work work, boolean parallel) throws IOException {
        long warmUntil = System.nanoTime() + 500_000_000;
        while (System.nanoTime() < warmUntil) once(source, work, parallel);
        double[] times = new double[15];
        for (int i = 0; i < times.length; i++) times[i] = once(source, work, parallel);
        Arrays.sort(times);
        return times[times.length / 2];
    }

    static double once(Source source, Work work, boolean parallel) throws IOException {
        long start = System.nanoTime();
        try (Stream<String> lines = source.open()) {
            sink = work.run(parallel ? lines.parallel() : lines);
        }
        return (System.nanoTime() - start) / 1e6;
    }

    static void row(String name, Source source) throws IOException {
        System.out.printf(
                "%8d %8.1f %6.1f %10.1f %6.1f   %s%n",
                firstPart(source),
                measure(source, SplitCost::light, false),
                measure(source, SplitCost::light, true),
                measure(source, SplitCost::heavy, false),
                measure(source, SplitCost::heavy, true),
                name);
    }

    public static void main(String[] args) throws IOException {
        List<String> array =
                new ArrayList<>(
                        IntStream.range(0, 200_000)
                                .mapToObj(i -> (i % 50 == 0 ? "ERROR s" : "OK s") + i + " claude 1200 -")
                                .toList());
        List<String> linked = new LinkedList<>(array);
        Path file = Files.createTempFile("calls", ".log");
        try {
            Files.write(file, array);
            System.out.println("第一刀    轻活：顺序   并行  重活：顺序   并行   单位毫秒，共二十万行");
            // region rows
            row("ArrayList", () -> array.stream());
            row("Files.lines", () -> Files.lines(file));
            row("BufferedReader.lines", () -> {
                BufferedReader reader = Files.newBufferedReader(file);
                return reader.lines().onClose(() -> close(reader));
            });
            row("LinkedList", () -> linked.stream());
            row("Stream.iterate", () -> Stream.iterate(0, i -> i + 1)
                    .limit(array.size())
                    .map(i -> array.get(i)));
            // endregion rows
        } finally {
            Files.delete(file);
        }
    }

    static void close(BufferedReader reader) {
        try {
            reader.close();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
