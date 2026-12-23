/** 分配同样多的内存，一次大块，一次小块。参数：每块多少 KB。 */
public class Humongous {
    static byte[] sink;

    public static void main(String[] args) {
        // region allocate
        int blockKb = Integer.parseInt(args[0]);
        int blocks = 600 * 1024 / blockKb;
        for (int i = 0; i < blocks; i++) sink = new byte[blockKb * 1024];
        // endregion allocate
        System.out.println("分配了 600 MB，每块 " + blockKb + " KB");
    }
}
