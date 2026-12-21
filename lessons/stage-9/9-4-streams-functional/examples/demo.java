import com.example.logs.*; import java.util.*;
public class GradeMain {
 public static void main(String[] a){var s=new LogStats();var logs=List.of(new LogEntry("INFO","/a",20),new LogEntry("ERROR","/b",90),new LogEntry("ERROR","/b",110),new LogEntry("INFO","/a",40));
  check("按级别计数",()->s.countByLevel(logs).equals(Map.of("INFO",2L,"ERROR",2L)));
  check("筛出慢路径并去重",()->s.slowPaths(logs,80).equals(List.of("/b")));
  check("首条错误是 Optional",()->s.firstError(logs).map(LogEntry::path).orElse("").equals("/b"));
  check("没有错误时返回空 Optional",()->s.firstError(List.of(new LogEntry("INFO","/a",1))).isEmpty());
  check("按路径平均延迟",()->s.averageLatency(logs).get("/b")==100.0);
  check("统计不改动输入顺序",()->logs.get(0).level().equals("INFO"));
  check("阈值使用严格大于",()->s.slowPaths(List.of(new LogEntry("INFO","/x",80)),80).isEmpty());
 } static void check(String n,Check c){try{if(c.ok())System.out.println("PASS|"+n);else System.out.println("FAIL|"+n+"|期望：通过|实际：未通过");}catch(Throwable e){System.out.println("FAIL|"+n+"|期望：通过|实际："+e.getClass().getSimpleName());}} interface Check{boolean ok();}
}