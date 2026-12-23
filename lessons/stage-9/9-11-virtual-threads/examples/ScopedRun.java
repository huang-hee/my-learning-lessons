/** 作用域值，JDK 21 里是预览特性：java --enable-preview --source 21 ScopedRun.java */
public class ScopedRun {
    // region scoped
    static final ScopedValue<String> RUN_ID = ScopedValue.newInstance();

    public static void main(String[] args) throws Exception {
        ScopedValue.where(RUN_ID, "run-1").run(() -> {
            log("开始"); // 里面调用的方法都读得到，不用一层层传参数
            ScopedValue.where(RUN_ID, "run-1/tool")
                    .run(() -> log("调用工具"));
            log("结束"); // 里层的值已经自动撤掉
        });
        System.out.println("离开之后还有值吗：" + RUN_ID.isBound());
    }

    static void log(String text) {
        System.out.println("[" + RUN_ID.get() + "] " + text);
    }
    // endregion scoped
}
