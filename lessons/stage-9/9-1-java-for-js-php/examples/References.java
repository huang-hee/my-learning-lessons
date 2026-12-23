import java.util.Arrays;

class References {
    static class Session {
        String title;

        Session(String title) {
            this.title = title;
        }
    }

    // region rename
    static void rename(Session session, int count) {
        session.title = "改过的标题";
        session = new Session("另一个会话");
        session.title = "再改一次";
        count = 99;
    }
    // endregion rename

    public static void main(String[] args) {
        // region call
        System.out.println("① 传给方法");
        int count = 1;
        Session first = new Session("报销");
        Session second = first;
        rename(first, count);
        System.out.println("first.title = " + first.title);
        System.out.println("second.title = " + second.title);
        System.out.println("count = " + count);
        // endregion call

        // region compare
        System.out.println("② == 和 equals");
        Session third = new Session("改过的标题");
        System.out.println("first == second：" + (first == second));
        System.out.println("first == third：" + (first == third));
        System.out.println("first.equals(third)：" + first.equals(third));
        // endregion compare

        // region array
        System.out.println("③ 数组");
        int[] tokens = {1200, 800, 300};
        int[] alias = tokens;
        int[] copy = tokens.clone();
        tokens[0] = 0;
        System.out.println("alias：" + Arrays.toString(alias));
        System.out.println("copy：" + Arrays.toString(copy));
        int[] same = {1200, 800, 300};
        System.out.println("copy.equals(same)：" + copy.equals(same));
        System.out.println("Arrays.equals(copy, same)："
                + Arrays.equals(copy, same));
        System.out.println("直接打印 copy：" + copy);
        System.out.println(tokens[3]);
        // endregion array
    }
}
