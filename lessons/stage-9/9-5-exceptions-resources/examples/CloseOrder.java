public class CloseOrder {
    // region resource
    record Resource(String name, boolean failsToClose) implements AutoCloseable {
        Resource {
            System.out.println("  打开 " + name);
        }

        @Override
        public void close() {
            System.out.println("  关闭 " + name);
            if (failsToClose) throw new IllegalStateException("关闭 " + name + " 失败");
        }
    }
    // endregion resource

    public static void main(String[] args) {
        System.out.println("---- try-with-resources ----");
        report(CloseOrder::withResources);
        System.out.println("---- 手写 finally ----");
        report(CloseOrder::byHand);
    }

    // region with-resources
    static void withResources() {
        try (Resource connection = new Resource("连接", true);
                Resource statement = new Resource("语句", true)) {
            System.out.println("  使用 " + statement.name());
            throw new IllegalStateException("查询超时");
        }
    }
    // endregion with-resources

    // region by-hand
    static void byHand() {
        Resource connection = new Resource("连接", true);
        try {
            throw new IllegalStateException("查询超时");
        } finally {
            connection.close();
        }
    }
    // endregion by-hand

    // region report
    static void report(Runnable task) {
        try {
            task.run();
        } catch (IllegalStateException e) {
            System.out.println("抛出来的是：" + e.getMessage());
            for (Throwable later : e.getSuppressed()) {
                System.out.println("  被抑制的：" + later.getMessage());
            }
        }
    }
    // endregion report
}
