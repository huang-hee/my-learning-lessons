class ConcatCost {
    public static void main(String[] args) {
        for (int n : new int[] {20_000, 40_000, 80_000}) {
            long start = System.nanoTime();
            String text = "";
            for (int i = 0; i < n; i++) {
                text += "x";
            }
            long plus = (System.nanoTime() - start) / 1_000_000;

            start = System.nanoTime();
            StringBuilder out = new StringBuilder();
            for (int i = 0; i < n; i++) {
                out.append("x");
            }
            long builder = (System.nanoTime() - start) / 1_000_000;
            System.out.println(n + " 次：+= 用了 " + plus + " ms，StringBuilder 用了 " + builder + " ms，长度 "
                    + text.length() + " / " + out.length());
        }
    }
}
