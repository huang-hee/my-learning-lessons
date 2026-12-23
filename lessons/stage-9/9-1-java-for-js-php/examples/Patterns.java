class Patterns {
    // region instance
    static int lengthOf(Object value) {
        if (value instanceof String text && !text.isBlank()) {
            return text.length();
        }
        return 0;
    }
    // endregion instance

    // region switch
    static String show(Object value) {
        return switch (value) {
            case null -> "没有值";
            case Integer n when n < 0 -> "负数 " + n;
            case Integer n -> "整数 " + n;
            case String text -> "文字，" + text.length() + " 个字符";
            case int[] numbers -> "数组，" + numbers.length + " 个数";
            default -> "其他：" + value.getClass().getName();
        };
    }
    // endregion switch

    public static void main(String[] args) {
        System.out.println(lengthOf("你好") + " " + lengthOf(42) + " " + lengthOf(null));
        Object[] values = {null, -3, 42, "你好", new int[] {1, 2}, 3.14};
        for (Object value : values) {
            System.out.println(show(value));
        }
    }
}
