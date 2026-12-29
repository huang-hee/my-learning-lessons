import java.util.List;
import java.util.function.Consumer;

/** 企业批准了，三次都没送到。只有一个 status 字段，和分成三个字段，各能看出什么。 */
public class OneField {
    // #region one
    static class OneStatus {
        String status = "PENDING";

        void on(String event) {
            switch (event) {
                case "企业批准" -> status = "APPROVED";
                case "三次没送到" -> status = "FAILED";
                case "重新投递" -> status = "PENDING";
                default -> status = "DONE";
            }
        }
    }
    // #endregion one

    // #region three
    static class ThreeStatuses {
        String decision = "pending";    // 企业怎么决定的，只有企业能改
        String local = "pending";       // 工作台写进去了没有
        String delivery = "none";       // 这一轮投递到了哪一步

        void on(String event) {
            switch (event) {
                case "企业批准" -> {
                    decision = "approved";
                    delivery = "pending";
                }
                case "三次没送到" -> delivery = "dead_letter";
                case "重新投递" -> delivery = "pending";
                default -> {
                    delivery = "delivered";
                    local = decision;
                }
            }
        }
    }
    // #endregion three

    public static void main(String[] args) {
        var one = new OneStatus();
        var three = new ThreeStatuses();
        Consumer<String> both = event -> {
            one.on(event);
            three.on(event);
            System.out.println(event);
            System.out.println("  一个字段：" + one.status);
            System.out.println("  三个字段：企业=" + three.decision + "，工作台=" + three.local
                    + "，投递=" + three.delivery);
        };
        List.of("企业批准", "三次没送到", "重新投递", "送到了").forEach(both);
    }
}
