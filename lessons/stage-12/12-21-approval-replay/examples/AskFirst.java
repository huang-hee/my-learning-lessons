import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.TimeoutException;

/** 反过来的方向：工作台请企业系统建审批单，等到超时也没有回答。对方的接口不认操作号，不会去重。 */
public class AskFirst {
    /** 企业系统的旧接口：每调一次就建一张。备注里写着工作台的工单号，可以按备注查。 */
    static class OldApprovals {
        final Map<String, String> noteById = new LinkedHashMap<>();
        /** 下一次调用会怎样：办完再丢掉回答，或者根本没有收到 */
        String nextFailure = "";

        String create(String note) throws TimeoutException {
            String failure = nextFailure;
            nextFailure = "";
            if (failure.equals("没有收到")) throw new TimeoutException();
            String id = "INC-" + (123 + noteById.size());
            noteById.put(id, note);
            if (failure.equals("回答丢了")) throw new TimeoutException();
            return id;
        }

        Optional<String> findByNote(String note) {
            return noteById.entrySet().stream().filter(each -> each.getValue().equals(note))
                    .map(Map.Entry::getKey).findFirst();
        }
    }

    // #region blind
    static String resend(OldApprovals enterprise, String ticketId) throws TimeoutException {
        try {
            return enterprise.create(ticketId);
        } catch (TimeoutException unknown) {
            return enterprise.create(ticketId);
        }
    }
    // #endregion blind

    // #region ask
    static String askThenResend(OldApprovals enterprise, String ticketId) throws TimeoutException {
        try {
            return enterprise.create(ticketId);
        } catch (TimeoutException unknown) {
            Optional<String> done = enterprise.findByNote(ticketId);
            return done.isPresent() ? done.get() : enterprise.create(ticketId);
        }
    }
    // #endregion ask

    interface Submit {
        String run(OldApprovals enterprise, String ticketId) throws TimeoutException;
    }

    static void show(String title, Submit submit) throws TimeoutException {
        System.out.println(title);
        for (String failure : new String[] {"没有收到", "回答丢了"}) {
            var enterprise = new OldApprovals();
            enterprise.nextFailure = failure;
            String id = submit.run(enterprise, "WO-1001");
            System.out.println("  " + failure + "：拿到 " + id + "，企业那边有 " + enterprise.noteById.keySet());
        }
    }

    public static void main(String[] args) throws TimeoutException {
        show("超时就再发一次", AskFirst::resend);
        show("先查一下办了没有，没有再发", AskFirst::askThenResend);
    }
}
