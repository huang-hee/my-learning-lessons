class NotATool {
    interface Tool {
        String name();
    }

    interface Model {
        String name();
    }

    static void register(Tool tool) {}

    public static void main(String[] args) {
        // region code
        Model model = () -> "claude";
        register(model);
        Tool tool = model;
        // endregion code
    }
}
