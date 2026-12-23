/** 用 javap 看一个方法的局部变量表和操作数栈。 */
public class Frames {
    // region add
    static int total(int price, int count) {
        int sum = price * count;
        return sum + 1;
    }
    // endregion add

    public static void main(String[] args) {
        System.out.println(total(30, 2));
    }
}
