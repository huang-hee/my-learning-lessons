import java.util.*; import java.util.concurrent.*; import java.util.function.*;
public class AsyncTasks {
 public static CompletableFuture<List<String>> collect(List<Supplier<String>> tasks, ExecutorService executor) {
   List<String> results=new ArrayList<>(); for(var task:tasks) results.add(task.get());
   return CompletableFuture.completedFuture(results);
 }
}