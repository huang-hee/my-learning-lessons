import java.math.BigDecimal;

class Numbers {
    static int count;
    static String title;

    public static void main(String[] args) {
        // region declare
        System.out.println("① 声明");
        int tokens = 1200;
        long total = 3_000_000_000L;
        double price = 0.5;
        boolean done = false;
        char first = '语';
        System.out.println(tokens + " " + total + " " + price
                + " " + done + " " + first);
        System.out.println("没赋值的字段：count = " + count
                + "，title = " + title);
        // endregion declare

        // region integer
        System.out.println("② 整数");
        System.out.println("7 / 2 = " + 7 / 2
                + "，-7 / 2 = " + -7 / 2 + "，-7 % 2 = " + -7 % 2);
        System.out.println("7 / 2.0 = " + 7 / 2.0);
        int max = Integer.MAX_VALUE;
        System.out.println("max + 1 = " + (max + 1));
        System.out.println("(int) total = " + (int) total);
        try {
            Math.addExact(max, 1);
        } catch (ArithmeticException error) {
            System.out.println("Math.addExact：" + error.getMessage());
        }
        // endregion integer

        // region decimal
        System.out.println("③ 小数");
        System.out.println("0.1 + 0.2 = " + (0.1 + 0.2));
        System.out.println("BigDecimal："
                + new BigDecimal("0.1").add(new BigDecimal("0.2")));
        System.out.println("new BigDecimal(0.1) = " + new BigDecimal(0.1));
        // endregion decimal
    }
}
