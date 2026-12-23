class Tools {
    // region interface
    interface Tool {
        String name();

        String run(String input);

        default String describe() {
            return "工具 " + name();
        }
    }
    // endregion interface

    // region abstract
    abstract static class LoggedTool implements Tool {
        private int calls = 0;

        @Override
        public final String run(String input) {
            calls++;
            return "[第 " + calls + " 次] " + execute(input);
        }

        protected abstract String execute(String input);
    }
    // endregion abstract

    // region implement
    static class Reverse extends LoggedTool {
        @Override
        public String name() {
            return "reverse";
        }

        @Override
        protected String execute(String input) {
            return new StringBuilder(input).reverse().toString();
        }
    }
    // endregion implement

    public static void main(String[] args) {
        // region use
        Tool tool = new Reverse();
        System.out.println(tool.describe());
        System.out.println(tool.run("abc"));
        System.out.println(tool.run("差旅"));
        // endregion use
    }
}
