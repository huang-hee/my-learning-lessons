import java.lang.ref.WeakReference;

/** 两个对象互相引用，外面没人引用它们，会不会被回收。 */
public class Reach {
    // region node
    static class Node {
        Node other;
        final byte[] data = new byte[1_000_000];
    }

    static WeakReference<Node> makeCycle() {
        Node a = new Node();
        Node b = new Node();
        a.other = b;
        b.other = a;
        return new WeakReference<>(a);
    }
    // endregion node

    static Node root;

    public static void main(String[] args) {
        // region check
        WeakReference<Node> cycle = makeCycle();
        System.gc();
        System.out.println("只互相引用：" + (cycle.get() == null ? "已回收" : "还在"));

        WeakReference<Node> kept = makeCycle();
        root = kept.get();
        System.gc();
        System.out.println("静态字段引用着其中一个：" + (kept.get() == null ? "已回收" : "还在"));

        root = null;
        System.gc();
        System.out.println("静态字段置空之后：" + (kept.get() == null ? "已回收" : "还在"));
        // endregion check
    }
}
