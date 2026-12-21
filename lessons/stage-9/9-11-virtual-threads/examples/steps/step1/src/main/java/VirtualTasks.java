import java.util.*; import java.util.concurrent.*;
public class VirtualTasks {
 public static <T> List<T> run(List<Callable<T>> tasks, boolean virtual) throws Exception {
   try (var executor=Executors.newFixedThreadPool(Math.max(1,tasks.size()))) { return executor.invokeAll(tasks).stream().map(f->{try{return f.get();}catch(Exception e){throw new RuntimeException(e);}}).toList(); }
 }
}