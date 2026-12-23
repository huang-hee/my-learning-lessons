import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * 「登记要等的决定」和「告诉别人可以决定了」哪个在前。用户在两者之间批准时，后登记的一方永远等不到。
 * 运行：java LostSignal.java
 */
public class LostSignal {

    static final Map<String, CompletableFuture<String>> WAITING = new ConcurrentHashMap<>();

    public static void main(String[] args) throws Exception {
        System.out.println("先公布、再登记：" + publishThenRegister());
        System.out.println("先登记、再公布：" + registerThenPublish());
    }

    // region 两种顺序
    static String publishThenRegister() throws Exception {
        approve("call_1"); // 事件已经提交，用户立刻批准，而这时还没有人在等
        return await(WAITING.computeIfAbsent("call_1", id -> new CompletableFuture<>()));
    }

    static String registerThenPublish() throws Exception {
        CompletableFuture<String> decision =
                WAITING.computeIfAbsent("call_2", id -> new CompletableFuture<>());
        approve("call_2"); // 批准可以在 await 之前到：结果留在 CompletableFuture 里
        return await(decision);
    }

    /** 确认接口：把决定交给正在等它的线程。 */
    static void approve(String callId) {
        CompletableFuture<String> waiting = WAITING.get(callId);
        if (waiting != null) {
            waiting.complete("approve");
        }
    }
    // endregion 两种顺序

    static String await(CompletableFuture<String> decision) throws Exception {
        try {
            return "收到 " + decision.get(1, TimeUnit.SECONDS);
        } catch (TimeoutException e) {
            return "等了 1 秒，没有等到";
        }
    }
}
