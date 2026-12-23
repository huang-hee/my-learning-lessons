class ArrayStore {
    public static void main(String[] args) {
        // region code
        String[] names = {"claude", "gpt"};
        Object[] things = names;
        System.out.println("实际类型：" + things.getClass().getSimpleName());
        things[1] = 42;
        // endregion code
    }
}
