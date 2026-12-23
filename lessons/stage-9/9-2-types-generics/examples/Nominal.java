class Nominal {
    // region types
    interface Tool {
        String name();

        default String label() {
            return "工具 " + name();
        }

        static Tool of(String name) {
            return () -> name;
        }
    }

    interface Model {
        String name();
    }

    record Calculator() implements Tool, Model {
        @Override
        public String name() {
            return "calculator";
        }
    }
    // endregion types

    static void register(Tool tool) {
        System.out.println("登记了 " + tool.label());
    }

    public static void main(String[] args) {
        // region use
        register(new Calculator());
        register(Tool.of("save_note"));
        Model model = () -> "claude";
        register(() -> model.name());
        register(model::name);
        // endregion use
    }
}
