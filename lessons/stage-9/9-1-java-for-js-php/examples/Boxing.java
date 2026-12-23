class Boxing {
    public static void main(String[] args) {
        // region cache
        System.out.println("① 用 == 比较两个 Integer");
        Integer a = 127;
        Integer b = 127;
        Integer c = 128;
        Integer d = 128;
        System.out.println("127 == 127：" + (a == b));
        System.out.println("128 == 128：" + (c == d));
        System.out.println("equals：" + c.equals(d));
        // endregion cache

        // region mixed
        System.out.println("② 类型不同");
        Long id = 1L;
        System.out.println("id == 1：" + (id == 1));
        System.out.println("id.equals(1)：" + id.equals(1));
        System.out.println("id.equals(1L)：" + id.equals(1L));
        // endregion mixed

        // region unbox
        System.out.println("③ 拆箱遇到 null");
        Integer limit = null;
        int value = limit;
        System.out.println(value);
        // endregion unbox
    }
}
