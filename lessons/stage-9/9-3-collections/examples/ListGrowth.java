import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;

/** 看 ArrayList 里面那个数组多长。要加 --add-opens，见课文。 */
public class ListGrowth {
    // region capacity
    static int capacity(ArrayList<?> list) throws Exception {
        Field field = ArrayList.class.getDeclaredField("elementData");
        field.setAccessible(true);
        return ((Object[]) field.get(list)).length;
    }
    // endregion capacity

    public static void main(String[] args) throws Exception {
        // region growth
        ArrayList<Integer> list = new ArrayList<>();
        int last = capacity(list);
        System.out.println("刚创建：容量 " + last);
        for (int i = 1; i <= 100; i++) {
            list.add(i);
            int now = capacity(list);
            if (now != last) {
                System.out.println(
                        "放第 " + i + " 个：容量 " + last + " -> " + now);
                last = now;
            }
        }
        // endregion growth

        // region presized
        ArrayList<Integer> sized = new ArrayList<>(100);
        sized.addAll(list);
        System.out.println("事先说好 100 个：容量 " + capacity(sized));
        sized.subList(1, 100).clear();
        System.out.println("删到剩 " + sized.size() + " 个：容量 " + capacity(sized));
        sized.trimToSize();
        System.out.println("trimToSize 之后：容量 " + capacity(sized));
        // endregion presized
    }
}
