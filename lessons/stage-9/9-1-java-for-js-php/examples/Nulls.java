import java.util.Objects;
import java.util.Optional;

class Nulls {
    record User(String name, String email) {}

    record Run(String id, User owner) {}

    // region find
    static Optional<User> find(User[] users, String name) {
        for (User user : users) {
            if (user.name().equals(name)) return Optional.of(user);
        }
        return Optional.empty();
    }
    // endregion find

    public static void main(String[] args) {
        // region optional
        System.out.println("① Optional");
        User[] users = {new User("小明", "ming@example.com"),
                new User("小红", null)};
        System.out.println(find(users, "小明").map(User::email)
                .orElse("没有邮箱"));
        System.out.println(find(users, "小红").map(User::email)
                .orElse("没有邮箱"));
        System.out.println(find(users, "小刚").map(User::email)
                .orElse("没有邮箱"));
        // endregion optional

        // region require
        System.out.println("② 早一点报错");
        try {
            Objects.requireNonNull(users[1].email(), "小红没有填邮箱");
        } catch (NullPointerException error) {
            System.out.println(error.getMessage());
        }
        // endregion require

        // region npe
        System.out.println("③ 空指针");
        Run run = new Run("r1", null);
        System.out.println(run.owner().email().length());
        // endregion npe
    }
}
