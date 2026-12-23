public class LogAndThrow {
    public static void main(String[] args) {
        try {
            handleRequest();
        } catch (RuntimeException e) {
            System.out.println("ERROR 请求失败：" + e);
        }
    }

    // region layers
    static void handleRequest() {
        try {
            importSession();
        } catch (RuntimeException e) {
            System.out.println("ERROR 导入接口出错：" + e);
            throw e;
        }
    }

    static void importSession() {
        try {
            throw new IllegalStateException("数据库断开了");
        } catch (RuntimeException e) {
            System.out.println("ERROR 导入会话出错：" + e);
            throw e;
        }
    }
    // endregion layers
}
