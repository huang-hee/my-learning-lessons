import java.util.*; import java.util.concurrent.*; import java.util.function.*;
public class AsyncTasks {
 public static CompletableFuture<List<String>> collect(List<Supplier<String>> tasks, ExecutorService executor) {
   var futures=tasks.stream().map(task->CompletableFuture.supplyAsync(task,executor)).toList();
   return CompletableFuture.allOf(futures.toArray(CompletableFuture[]::new)).thenApply(ignored -> futures.stream().map(CompletableFuture::join).toList());
 }
}