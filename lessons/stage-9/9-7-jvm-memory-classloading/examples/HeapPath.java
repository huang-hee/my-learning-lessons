import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.Set;

/**
 * 分析堆转储文件：java HeapPath.java 文件.hprof [类名]
 *
 * <p>不写类名时，按类列出占用；写了类名，从 GC 根出发，找出是谁引用着它的对象。
 */
public class HeapPath {
    record Field(String name, int type) {}

    record ClassInfo(long id, long superId, long loaderId, List<Field> fields) {}

    /** 一条引用：从哪个对象、经过哪个字段。 */
    record Link(long from, String via) {}

    record Edge(long to, String via) {}

    private final ByteBuffer dump;
    private final Map<Long, String> strings = new HashMap<>();
    private final Map<Long, String> classNames = new HashMap<>();
    private final Map<Long, ClassInfo> classes = new HashMap<>();
    private final Map<Long, List<Edge>> statics = new HashMap<>();
    private final Map<Long, Integer> positions = new HashMap<>();
    private final Map<Long, String> roots = new HashMap<>();
    private final Map<String, long[]> totals = new HashMap<>();

    HeapPath(ByteBuffer dump) {
        this.dump = dump;
    }

    public static void main(String[] args) throws IOException {
        try (FileChannel channel = FileChannel.open(Path.of(args[0]))) {
            var dump = channel.map(FileChannel.MapMode.READ_ONLY, 0, channel.size());
            HeapPath heap = new HeapPath(dump);
            heap.readFile();
            if (args.length == 1) heap.printTotals();
            else heap.printPaths(args[1]);
        }
    }

    private void printTotals() {
        System.out.println("      个数         字节  类");
        totals.entrySet().stream()
                .sorted(Comparator.comparingLong(entry -> -entry.getValue()[1]))
                .limit(8)
                .forEach(
                        entry -> {
                            long[] sum = entry.getValue();
                            System.out.printf("%10d %12d  %s%n", sum[0], sum[1], entry.getKey());
                        });
    }

    // region search
    /** 从 GC 根出发，一圈圈往外找，记下每个对象是从哪里走到的。 */
    private Map<Long, Link> walk() {
        Map<Long, Link> cameFrom = new HashMap<>();
        // 先走类的静态字段，走不到的再从线程栈找
        for (boolean fromClass : new boolean[] {true, false}) {
            Queue<Long> queue = new ArrayDeque<>();
            for (var root : roots.entrySet()) {
                if (classNames.containsKey(root.getKey()) != fromClass) continue;
                var link = new Link(0, root.getValue());
                if (cameFrom.putIfAbsent(root.getKey(), link) == null) queue.add(root.getKey());
            }
            while (!queue.isEmpty()) {
                long id = queue.remove();
                for (Edge edge : edges(id)) {
                    var link = new Link(id, edge.via());
                    if (cameFrom.putIfAbsent(edge.to(), link) == null) queue.add(edge.to());
                }
            }
        }
        return cameFrom;
    }

    // endregion search

    /** 同一个类的每个对象都找一条路径，形状相同的合在一起数。 */
    private void printPaths(String target) {
        Map<Long, Link> cameFrom = walk();
        Map<String, long[]> shapes = new HashMap<>();
        for (long id : cameFrom.keySet()) {
            if (!describe(id).equals(target)) continue;
            long[] sum = shapes.computeIfAbsent(chain(id, cameFrom), shape -> new long[2]);
            sum[0]++;
            sum[1] += bytesOf(id);
        }
        if (shapes.isEmpty()) System.out.println("从 GC 根出发到不了任何 " + target);
        shapes.entrySet().stream()
                .sorted(Comparator.comparingLong(shape -> -shape.getValue()[1]))
                .limit(2)
                .forEach(
                        shape -> {
                            long[] sum = shape.getValue();
                            System.out.println(sum[0] + " 个，" + sum[1] + " 字节：" + shape.getKey());
                        });
    }

    private String chain(long id, Map<Long, Link> cameFrom) {
        List<String> lines = new ArrayList<>();
        for (long at = id; at != 0; at = cameFrom.get(at).from()) {
            String via = cameFrom.get(at).via();
            if (!via.equals("字段 next")) lines.addFirst("  " + via + " -> " + describe(at));
        }
        return "\n" + String.join("\n", lines);
    }

    private String describe(long id) {
        if (classNames.containsKey(id)) return "类 " + classNames.get(id);
        Integer position = positions.get(id);
        if (position == null) return "?";
        int tag = dump.get(position);
        int at = position + 1 + 8 + 4;
        if (tag == 0x21) return classNames.get(dump.getLong(at));
        if (tag == 0x22) return classNames.get(dump.getLong(at + 4));
        return arrayName(dump.get(at + 4));
    }

    private static String arrayName(int type) {
        return type == 8 ? "byte[]" : type == 10 ? "int[]" : "其他基本类型数组";
    }

    /** 一个对象自己的数据有多少字节，不含对象头。 */
    private long bytesOf(long id) {
        Integer position = positions.get(id);
        if (position == null) return 0;
        int tag = dump.get(position);
        int at = position + 1 + 8 + 4;
        if (tag == 0x21) return dump.getInt(at + 8);
        if (tag == 0x22) return dump.getInt(at) * 8L;
        return (long) dump.getInt(at) * sizeOf(dump.get(at + 4));
    }

    /** 一个对象直接引用的其他对象。弱引用不算。 */
    private List<Edge> edges(long id) {
        if (classNames.containsKey(id)) return statics.getOrDefault(id, List.of());
        List<Edge> found = new ArrayList<>();
        Integer position = positions.get(id);
        if (position == null) return found;
        int tag = dump.get(position);
        int at = position + 1 + 8 + 4;
        if (tag == 0x21) {
            long classId = dump.getLong(at);
            found.add(new Edge(classId, "它的类"));
            at += 8 + 4;
            for (long type = classId; type != 0; type = classes.get(type).superId()) {
                for (Field field : classes.get(type).fields()) {
                    if (field.type() == 2 && !field.name().equals("referent")) {
                        add(found, dump.getLong(at), "字段 " + field.name());
                    }
                    at += sizeOf(field.type());
                }
            }
        } else if (tag == 0x22) {
            int length = dump.getInt(at);
            for (int i = 0; i < length; i++) {
                add(found, dump.getLong(at + 12 + i * 8), "数组元素");
            }
        }
        return found;
    }

    private static void add(List<Edge> edges, long to, String via) {
        if (to != 0) edges.add(new Edge(to, via));
    }

    private void readFile() {
        while (dump.get() != 0) {}
        if (dump.getInt() != 8) throw new IllegalArgumentException("只支持 64 位 JVM 的转储文件");
        dump.getLong();
        while (dump.hasRemaining()) {
            int tag = dump.get();
            dump.getInt();
            int end = Math.toIntExact(Integer.toUnsignedLong(dump.getInt()) + dump.position());
            if (tag == 0x01) {
                long id = dump.getLong();
                byte[] text = new byte[end - dump.position()];
                dump.get(text);
                strings.put(id, new String(text, StandardCharsets.UTF_8));
            } else if (tag == 0x02) {
                dump.getInt();
                long id = dump.getLong();
                dump.getInt();
                classNames.put(id, pretty(strings.get(dump.getLong()).replace('/', '.')));
            } else if (tag == 0x0C || tag == 0x1C) {
                while (dump.position() < end) readHeapRecord();
            }
            dump.position(end);
        }
        Set<Long> custom = new HashSet<>();
        for (ClassInfo info : classes.values()) {
            String loader = info.loaderId() == 0 ? "" : describe(info.loaderId());
            if (!loader.isEmpty() && !loader.startsWith("jdk.internal")) custom.add(info.id());
            else roots.put(info.id(), "已加载");
        }
        custom.forEach(roots::remove);
    }

    /** 转储文件里数组写成 [Ljava.lang.Object; 这样，换成源码里的写法。 */
    private static String pretty(String name) {
        return name.startsWith("[L") ? name.substring(2, name.length() - 1) + "[]" : name;
    }

    private void readHeapRecord() {
        int start = dump.position();
        int tag = dump.get() & 0xFF;
        long id = dump.getLong();
        switch (tag) {
            case 0x01 -> root(id, "JNI 引用", 8);
            case 0x02 -> root(id, "JNI 局部引用", 8);
            case 0x03 -> root(id, "线程栈上的局部变量", 8);
            case 0x04, 0x06 -> root(id, "线程栈", 4);
            case 0x05, 0x07, 0xFF -> root(id, "其他 GC 根", 0);
            case 0x08 -> root(id, "运行中的线程", 8);
            case 0x20 -> readClass(id);
            case 0x21 -> {
                positions.put(id, start);
                dump.getInt();
                long classId = dump.getLong();
                int length = dump.getInt();
                count(classNames.get(classId), length);
                skip(length);
            }
            case 0x22 -> {
                positions.put(id, start);
                dump.getInt();
                int length = dump.getInt();
                count(classNames.get(dump.getLong()), length * 8L);
                skip(length * 8);
            }
            case 0x23 -> {
                positions.put(id, start);
                dump.getInt();
                int length = dump.getInt();
                int type = dump.get();
                count(arrayName(type), (long) length * sizeOf(type));
                skip(length * sizeOf(type));
            }
            default -> throw new IllegalStateException("不认识的记录 0x" + Integer.toHexString(tag));
        }
    }

    private void readClass(long id) {
        dump.getInt();
        long superId = dump.getLong();
        long loaderId = dump.getLong();
        skip(8 * 4 + 4);
        int constants = dump.getShort();
        for (int i = 0; i < constants; i++) {
            dump.getShort();
            skip(sizeOf(dump.get()));
        }
        List<Edge> links = new ArrayList<>();
        add(links, loaderId, "它的类加载器");
        int count = dump.getShort();
        for (int i = 0; i < count; i++) {
            String name = strings.get(dump.getLong());
            int type = dump.get();
            if (type == 2) add(links, dump.getLong(), "静态字段 " + name);
            else skip(sizeOf(type));
        }
        statics.put(id, links);
        List<Field> fields = new ArrayList<>();
        int own = dump.getShort();
        for (int i = 0; i < own; i++) {
            fields.add(new Field(strings.get(dump.getLong()), dump.get()));
        }
        classes.put(id, new ClassInfo(id, superId, loaderId, fields));
    }

    private void root(long id, String kind, int rest) {
        roots.putIfAbsent(id, kind);
        skip(rest);
    }

    private void count(String type, long bytes) {
        long[] total = totals.computeIfAbsent(type, name -> new long[2]);
        total[0]++;
        total[1] += bytes;
    }

    private void skip(int bytes) {
        dump.position(dump.position() + bytes);
    }

    private static int sizeOf(int type) {
        return switch (type) {
            case 2, 7, 11 -> 8;
            case 6, 10 -> 4;
            case 5, 9 -> 2;
            default -> 1;
        };
    }
}
