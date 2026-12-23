/** 编译不过：var 不知道这个 Lambda 该实现哪个接口。 */
public class NoTarget {
    public static void main(String[] args) {
        var upper = (String text) -> text.toUpperCase();
        System.out.println(upper);
    }
}
