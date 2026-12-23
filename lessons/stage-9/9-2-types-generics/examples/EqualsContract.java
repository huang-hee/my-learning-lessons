import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

class EqualsContract {
    // region broken-hash
    static class NoHash {
        final String name;

        NoHash(String name) {
            this.name = name;
        }

        @Override
        public boolean equals(Object other) {
            return other instanceof NoHash that && name.equals(that.name);
        }
    }
    // endregion broken-hash

    // region overload
    static class Overloaded {
        final String name;

        Overloaded(String name) {
            this.name = name;
        }

        public boolean equals(Overloaded other) {
            return name.equals(other.name);
        }

        @Override
        public int hashCode() {
            return name.hashCode();
        }
    }
    // endregion overload

    // region asymmetric
    static class LooseName {
        final String name;

        LooseName(String name) {
            this.name = name;
        }

        @Override
        public boolean equals(Object other) {
            if (other instanceof String s) return name.equalsIgnoreCase(s);
            return other instanceof LooseName that
                    && name.equalsIgnoreCase(that.name);
        }

        @Override
        public int hashCode() {
            return name.toLowerCase(Locale.ROOT).hashCode();
        }
    }
    // endregion asymmetric

    // region subclass
    static class Tool {
        final String name;

        Tool(String name) {
            this.name = name;
        }

        @Override
        public boolean equals(Object other) {
            return other instanceof Tool that && name.equals(that.name);
        }

        @Override
        public int hashCode() {
            return name.hashCode();
        }
    }

    static class VersionedTool extends Tool {
        final int version;

        VersionedTool(String name, int version) {
            super(name);
            this.version = version;
        }

        @Override
        public boolean equals(Object other) {
            return other instanceof VersionedTool that
                    && super.equals(that) && version == that.version;
        }
    }
    // endregion subclass

    record Image(String id, byte[] data) {}

    public static void main(String[] args) {
        // region use-hash
        System.out.println("① 只写 equals，不写 hashCode");
        NoHash a = new NoHash("save_note");
        NoHash b = new NoHash("save_note");
        Map<NoHash, String> owners = new HashMap<>();
        owners.put(a, "笔记组");
        System.out.println("a.equals(b)：" + a.equals(b));
        System.out.println("owners.get(b)：" + owners.get(b));
        System.out.println("List.of(a).contains(b)："
                + List.of(a).contains(b));
        // endregion use-hash

        // region use-overload
        System.out.println("② equals 的参数写成了自己的类型");
        Overloaded c = new Overloaded("save_note");
        Overloaded d = new Overloaded("save_note");
        System.out.println("c.equals(d)：" + c.equals(d));
        Set<Overloaded> names = new HashSet<>(List.of(c));
        System.out.println("names.contains(d)：" + names.contains(d));
        // endregion use-overload

        // region use-asymmetric
        System.out.println("③ 两个方向结果不同");
        LooseName loose = new LooseName("Save_Note");
        System.out.println("loose.equals(\"save_note\")："
                + loose.equals("save_note"));
        System.out.println("\"save_note\".equals(loose)："
                + "save_note".equals(loose));
        System.out.println("List.of(loose).contains(\"save_note\")："
                + List.of(loose).contains("save_note"));
        System.out.println("List.of(\"save_note\").contains(loose)："
                + List.of("save_note").contains(loose));
        // endregion use-asymmetric

        // region use-subclass
        System.out.println("④ 子类多比较一个字段");
        Tool tool = new Tool("save_note");
        Tool versioned = new VersionedTool("save_note", 2);
        System.out.println("tool.equals(versioned)：" + tool.equals(versioned));
        System.out.println("versioned.equals(tool)：" + versioned.equals(tool));
        // endregion use-subclass

        // region use-array
        System.out.println("⑤ 记录里放数组");
        Image left = new Image("i1", new byte[] {1});
        Image right = new Image("i1", new byte[] {1});
        System.out.println("left.equals(right)：" + left.equals(right));
        // endregion use-array
    }
}
