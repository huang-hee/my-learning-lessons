import java.util.ArrayList;
import java.util.ConcurrentModificationException;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

/** 遍历时删元素：什么时候报错，什么时候悄悄漏掉，怎么写才对。 */
public class RemoveWhileIterating {
    // region for-each
    static void forEachRemove(List<String> runs) {
        System.out.print(runs + " 删掉 done：");
        try {
            for (String run : runs) {
                if (run.startsWith("done")) runs.remove(run);
            }
            System.out.println("没有报错，剩下 " + runs);
        } catch (ConcurrentModificationException e) {
            System.out.println(
                    "ConcurrentModificationException，剩下 " + runs);
        }
    }
    // endregion for-each

    static List<String> sample() {
        return new ArrayList<>(List.of("done1", "done2", "run1", "done3"));
    }

    public static void main(String[] args) {
        // region cases
        forEachRemove(new ArrayList<>(List.of("done1", "run1", "run2")));
        forEachRemove(new ArrayList<>(List.of("run1", "done1", "done2")));
        // endregion cases

        // region by-index
        List<String> byIndex = sample();
        for (int i = 0; i < byIndex.size(); i++) {
            if (byIndex.get(i).startsWith("done")) byIndex.remove(i);
        }
        System.out.println("从前往后按下标删：" + byIndex);
        // endregion by-index

        // region right
        List<String> byIterator = sample();
        Iterator<String> it = byIterator.iterator();
        while (it.hasNext()) {
            if (it.next().startsWith("done")) it.remove();
        }
        System.out.println("Iterator.remove：" + byIterator);

        List<String> byRemoveIf = sample();
        byRemoveIf.removeIf(run -> run.startsWith("done"));
        System.out.println("removeIf：" + byRemoveIf);

        Map<String, String> status =
                new HashMap<>(Map.of("r1", "done", "r2", "running"));
        status.values().removeIf(value -> value.equals("done"));
        System.out.println("删 values() 里的元素，Map 也少了一项：" + status);
        // endregion right
    }
}
