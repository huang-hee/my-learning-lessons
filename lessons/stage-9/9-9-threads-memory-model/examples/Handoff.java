import java.util.Map;

/** 借 volatile 变量交接一份普通数据。 */
public class Handoff {
    // region handoff
    static Map<String, String> tools; // 普通字段
    static volatile boolean ready;

    static void load() {
        tools = Map.of("search_notes", "搜索笔记", "write_note", "写笔记");
        ready = true;
    }

    static void serve() {
        while (!ready) Thread.onSpinWait();
        System.out.println("工具数：" + tools.size());
    }
    // endregion handoff

    // region join
    static int result; // 普通字段

    static int compute() throws InterruptedException {
        int input = 20; // 启动前写好的，新线程一定看得到
        Thread worker = new Thread(() -> result = input + 1);
        worker.start();
        worker.join();
        return result; // join 返回后，新线程写的一定看得到
    }
    // endregion join

    public static void main(String[] args) throws InterruptedException {
        Thread server = new Thread(Handoff::serve);
        server.start();
        load();
        server.join();
        System.out.println("结果：" + compute());
    }
}
