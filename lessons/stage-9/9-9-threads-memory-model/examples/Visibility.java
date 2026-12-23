/** 一个线程改了停止标志，另一个线程可能一直看不到。参数：plain、volatile、sleep。 */
public class Visibility {
    // region flags
    static boolean plainStop;
    static volatile boolean volatileStop;
    // endregion flags

    // region loops
    static long plainLoop() {
        long steps = 0;
        while (!plainStop) steps++;
        return steps;
    }

    static long volatileLoop() {
        long steps = 0;
        while (!volatileStop) steps++;
        return steps;
    }
    // endregion loops

    static long sleepLoop() {
        long steps = 0;
        while (!plainStop) {
            steps++;
            try {
                Thread.sleep(1);
            } catch (InterruptedException e) {
                return steps;
            }
        }
        return steps;
    }

    public static void main(String[] args) throws InterruptedException {
        String mode = args.length == 0 ? "plain" : args[0];
        // region main
        Thread worker = new Thread(() -> {
            long steps = switch (mode) {
                case "volatile" -> volatileLoop();
                case "sleep" -> sleepLoop();
                default -> plainLoop();
            };
            System.out.println("看到标志，一共循环了 " + steps + " 次");
        });
        worker.setDaemon(true);
        worker.start();

        Thread.sleep(1000);
        plainStop = true;
        volatileStop = true;
        System.out.println("main 把标志改成了 true");
        worker.join(2000);
        System.out.println("两秒后，循环线程的状态：" + worker.getState());
        // endregion main
    }
}
