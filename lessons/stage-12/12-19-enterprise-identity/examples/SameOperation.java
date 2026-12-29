import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/** 请求没有得到肯定的回答，再发一次时操作编号换不换。运行：java examples/SameOperation.java */
public class SameOperation {
    // #region enterprise
    /** 模拟企业系统：令牌不对就拒绝，什么都不做；同一个操作编号只建一张工单。 */
    static class Enterprise {
        String validToken = "token-1";
        boolean loseNextAnswer;
        private final Map<String, String> created = new LinkedHashMap<>();

        String create(String token, String operationId) {
            if (!token.equals(validToken)) return "401 invalid_token";
            String id = created.computeIfAbsent(operationId, any -> "INC-" + (123 + created.size()));
            if (loseNextAnswer) {
                loseNextAnswer = false;
                return "超时，没有收到回答";
            }
            return "201 " + id;
        }
    }
    // #endregion enterprise

    static void show(String step, String answer) {
        System.out.println("  " + step + " → " + answer);
    }

    public static void main(String[] args) {
        // #region rejected
        System.out.println("令牌被拒绝：请求在门口就被挡下，没有建单");
        var first = new Enterprise();
        first.validToken = "token-2";
        show("token-1 op-7", first.create("token-1", "op-7"));
        show("token-2 op-7", first.create("token-2", "op-7"));
        System.out.println("  工单：" + first.created.values());
        // #endregion rejected

        // #region lost
        System.out.println("回答丢了，重发时沿用操作编号");
        var second = new Enterprise();
        second.loseNextAnswer = true;
        show("token-1 op-7", second.create("token-1", "op-7"));
        show("token-1 op-7", second.create("token-1", "op-7"));
        System.out.println("  工单：" + second.created.values());

        System.out.println("回答丢了，每次发送都现生成一个编号");
        var third = new Enterprise();
        third.loseNextAnswer = true;
        show("token-1 随机编号", third.create("token-1", UUID.randomUUID().toString()));
        show("token-1 随机编号", third.create("token-1", UUID.randomUUID().toString()));
        System.out.println("  工单：" + third.created.values());
        // #endregion lost
    }
}
