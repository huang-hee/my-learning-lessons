import java.util.Arrays;

class Data {
    // region record
    record Usage(String model, int tokens) {
        Usage {
            if (tokens < 0) {
                throw new IllegalArgumentException("tokens 不能是负数：" + tokens);
            }
        }

        boolean expensive() {
            return tokens > 1000;
        }
    }
    // endregion record

    // region enum
    enum Status {
        QUEUED("排队中", false),
        RUNNING("进行中", false),
        COMPLETED("已完成", true);

        private final String label;
        private final boolean finished;

        Status(String label, boolean finished) {
            this.label = label;
            this.finished = finished;
        }

        String label() {
            return label;
        }

        boolean finished() {
            return finished;
        }
    }
    // endregion enum

    public static void main(String[] args) {
        // region use-record
        System.out.println("① 记录");
        Usage a = new Usage("claude", 1200);
        Usage b = new Usage("claude", 1200);
        System.out.println(a);
        System.out.println("a.model() = " + a.model()
                + "，a.expensive() = " + a.expensive());
        System.out.println("a == b：" + (a == b)
                + "，a.equals(b)：" + a.equals(b));
        // endregion use-record

        // region use-enum
        System.out.println("② 枚举");
        Status status = Status.valueOf("RUNNING");
        System.out.println(status + " " + status.label()
                + " " + status.finished());
        System.out.println(Arrays.toString(Status.values()));
        System.out.println("status == Status.RUNNING："
                + (status == Status.RUNNING));
        System.out.println(Status.valueOf("running"));
        // endregion use-enum
    }
}
