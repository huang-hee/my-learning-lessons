import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** CompletableFuture 的几种组合，对照 Promise。 */
public class Compose {
    static final ExecutorService pool = Executors.newFixedThreadPool(4);

    // region services
    static CompletableFuture<String> user(String id) {
        return CompletableFuture.supplyAsync(() -> slow("ada"), pool);
    }

    static CompletableFuture<Integer> quota(String name) {
        return CompletableFuture.supplyAsync(() -> slow(name.length() * 100), pool);
    }
    // endregion services

    static <T> T slow(T value) {
        try {
            Thread.sleep(50);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return value;
    }

    public static void main(String[] args) {
        // region chain
        CompletableFuture<String> title = user("u1").thenApply(name -> name.toUpperCase());
        CompletableFuture<Integer> left = user("u1").thenCompose(name -> quota(name));
        CompletableFuture<String> both =
                title.thenCombine(left, (name, tokens) -> name + " 还剩 " + tokens);
        System.out.println(both.join());
        // endregion chain

        // region all
        List<CompletableFuture<Integer>> each =
                List.of(quota("a"), quota("bb"), quota("ccc"));
        CompletableFuture<Void> all =
                CompletableFuture.allOf(each.toArray(CompletableFuture[]::new));
        all.join();
        List<Integer> values = each.stream().map(CompletableFuture::join).toList();
        System.out.println("allOf：" + values);
        // endregion all

        // region any
        Object fastest = CompletableFuture.anyOf(
                CompletableFuture.supplyAsync(() -> slow("慢的"), pool),
                CompletableFuture.completedFuture("现成的")).join();
        System.out.println("anyOf：" + fastest);
        // endregion any
        pool.shutdown();
    }
}
