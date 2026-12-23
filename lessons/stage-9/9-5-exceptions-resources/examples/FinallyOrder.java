public class FinallyOrder {
    public static void main(String[] args) {
        System.out.println("不出错时返回：" + run(false));
        System.out.println("出错时返回：" + run(true));
        System.out.println("finally 里改变量：" + changeLocal());
        System.out.println("finally 里 return：" + swallow());
    }

    // region order
    static String run(boolean fail) {
        try {
            System.out.println("  1 try 开始");
            if (fail) throw new IllegalStateException("出错了");
            System.out.println("  2 try 结束");
            return "try 的结果";
        } catch (IllegalStateException e) {
            System.out.println("  3 catch：" + e.getMessage());
            return "catch 的结果";
        } finally {
            System.out.println("  4 finally");
        }
    }
    // endregion order

    // region local
    static int changeLocal() {
        int count = 1;
        try {
            return count;
        } finally {
            count = 100;
        }
    }
    // endregion local

    // region swallow
    @SuppressWarnings("finally")
    static String swallow() {
        try {
            throw new IllegalStateException("数据库断开了");
        } finally {
            return "一切正常";
        }
    }
    // endregion swallow
}
