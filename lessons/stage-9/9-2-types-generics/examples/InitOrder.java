class InitOrder {
    // region classes
    static class Base {
        static {
            System.out.println("1 Base 的 static 块");
        }

        Base() {
            System.out.println("3 Base 的构造器，" + describe());
        }

        String describe() {
            return "Base";
        }
    }

    static class Child extends Base {
        static {
            System.out.println("2 Child 的 static 块");
        }

        private final String name;
        private String status = "ready";

        {
            System.out.println("4 Child 的实例块，status = " + status);
        }

        Child(String name) {
            super();
            System.out.println("5 Child 的构造器，status = " + status);
            this.name = name;
        }

        @Override
        String describe() {
            return "name=" + name + " status=" + status;
        }
    }
    // endregion classes

    public static void main(String[] args) {
        // region use
        Child child = new Child("计算器");
        System.out.println("6 完成，" + child.describe());
        System.out.println("再创建一个");
        new Child("笔记");
        // endregion use
    }
}
