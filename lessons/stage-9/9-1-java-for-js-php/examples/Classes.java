class Classes {
    // region session
    static class Session {
        private static int created = 0;

        private final String id;
        private String title;
        private int messageCount;

        Session(String id, String title) {
            this.id = id;
            this.title = title;
            created++;
        }

        Session(String id) {
            this(id, "新会话");
        }

        void rename(String title) {
            this.title = title;
        }

        static int created() {
            return created;
        }

        @Override
        public String toString() {
            return id + "「" + title + "」" + messageCount + " 条";
        }
    }
    // endregion session

    public static void main(String[] args) {
        // region use
        Session first = new Session("s1");
        Session second = new Session("s2", "报销");
        first.rename("差旅");
        System.out.println(first);
        System.out.println(second);
        System.out.println("一共创建了 " + Session.created() + " 个");
        // endregion use
    }
}
