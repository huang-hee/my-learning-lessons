public class FastThrow {
    static String title;

    public static void main(String[] args) {
        for (int i = 1; i <= 1_000_000; i++) {
            try {
                title.length();
            } catch (NullPointerException e) {
                int frames = e.getStackTrace().length;
                if (i == 1 || frames == 0) {
                    System.out.println("第 " + i + " 次：栈轨迹 " + frames + " 行，消息：" + e.getMessage());
                }
                if (frames == 0) return;
            }
        }
        System.out.println("一百万次以后，栈轨迹还在");
    }
}
