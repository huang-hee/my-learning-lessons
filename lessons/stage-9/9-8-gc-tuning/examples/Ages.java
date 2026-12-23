/** 留下 300 KB，再不停制造垃圾，看留下的那 300 KB 怎么变老、晋升。 */
public class Ages {
    static byte[][] survivors = new byte[3][];
    static byte[] garbage;

    public static void main(String[] args) {
        // region ages
        for (int i = 0; i < survivors.length; i++) survivors[i] = new byte[100_000];
        for (int i = 0; i < 60_000; i++) garbage = new byte[1_000];
        // endregion ages
        System.out.println("分配完了");
    }
}
