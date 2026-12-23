/** 不加同步就把刚造好的对象交给别的线程：对方可能拿到字段还没写好的对象。 */
public class Publish {
    // region classes
    static class Plain {
        int tokens;

        Plain(int tokens) {
            this.tokens = tokens;
        }
    }

    static class Frozen {
        final int tokens;

        Frozen(int tokens) {
            this.tokens = tokens;
        }
    }

    static Plain plain = new Plain(1);
    static Frozen frozen = new Frozen(1);
    // endregion classes

    static long plainHalf;
    static long frozenHalf;

    public static void main(String[] args) throws InterruptedException {
        // region reader
        // tokens 从来没有写过 0，读到 0 就是拿到了半成品
        Thread reader = new Thread(() -> {
            while (!Thread.currentThread().isInterrupted()) {
                if (plain.tokens == 0) plainHalf++;
                if (frozen.tokens == 0) frozenHalf++;
            }
        });
        // endregion reader
        reader.start();
        long created = 0;
        long end = System.nanoTime() + 5_000_000_000L;
        while (System.nanoTime() < end) {
            for (int i = 1; i <= 1000; i++) {
                plain = new Plain(i);
                frozen = new Frozen(i);
            }
            created += 1000;
        }
        reader.interrupt();
        reader.join();
        System.out.println("各造了 " + created / 10_000 + " 万个对象");
        System.out.println("普通字段，读到半成品：" + plainHalf + " 次");
        System.out.println("final 字段，读到半成品：" + frozenHalf + " 次");
    }
}
