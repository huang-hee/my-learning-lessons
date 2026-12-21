import java.util.*; import java.util.concurrent.*;
public class VirtualTasks {
 private static final int MAX_PLATFORM_THREADS = 32;
 public static <T> List<T> run(List<Callable<T>> tasks, boolean virtual) throws Exception {
   int parallelism = Math.min(Math.max(1, tasks.size()), MAX_PLATFORM_THREADS);
   try (ExecutorService executor = virtual ? Executors.newVirtualThreadPerTaskExecutor() : Executors.newFixedThreadPool(parallelism)) {
     return executor.invokeAll(tasks).stream().map(f -> {
       try { return f.get(); }
       catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new CompletionException(e); }
       catch (ExecutionException e) { throw new CompletionException(e.getCause()); }
     }).toList();
   }
 }
}
