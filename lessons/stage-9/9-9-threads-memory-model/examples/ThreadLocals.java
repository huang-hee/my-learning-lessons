/** ThreadLocal：每个线程一份自己的值。线程重复使用时，上一个请求的值会留下来。 */
public class ThreadLocals {
    // region local
    static final ThreadLocal<String> currentUser = new ThreadLocal<>();

    static void saveNote(String text) {
        System.out.println("  " + currentUser.get() + " 保存了：" + text);
    }
    // endregion local

    // region leak
    /** 错误写法：只在有登录信息时设置，用完不清。 */
    static void leaky(String user, String text) {
        if (user != null) currentUser.set(user);
        saveNote(text);
    }
    // endregion leak

    // region clean
    static void clean(String user, String text) {
        try {
            if (user != null) currentUser.set(user);
            saveNote(text);
        } finally {
            currentUser.remove();
        }
    }
    // endregion clean

    public static void main(String[] args) throws InterruptedException {
        // region main
        System.out.println("同一个线程先后处理两个请求，第二个没有登录：");
        Thread worker = new Thread(() -> {
            leaky("ada", "买菜");
            leaky(null, "匿名留言");
        });
        worker.start();
        worker.join();

        System.out.println("用完就清：");
        Thread careful = new Thread(() -> {
            clean("ada", "买菜");
            clean(null, "匿名留言");
        });
        careful.start();
        careful.join();
        // endregion main
    }
}
