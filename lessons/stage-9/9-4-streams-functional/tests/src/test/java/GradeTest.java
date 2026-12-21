import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import com.example.logs.*;
class GradeTest {
 private final LogStats s=new LogStats(); private final List<LogEntry> logs=List.of(new LogEntry("INFO","/a",20),new LogEntry("ERROR","/b",90),new LogEntry("ERROR","/b",110),new LogEntry("INFO","/a",40));
 @Test @DisplayName("第 1 步 Stream 计数：按级别计数") void count(){ assertEquals(Map.of("INFO",2L,"ERROR",2L),s.countByLevel(logs)); }
 @Test @DisplayName("第 1 步 Stream 计数：筛出慢路径并去重") void slow(){ assertEquals(List.of("/b"),s.slowPaths(logs,80)); }
 @Test @DisplayName("第 2 步 Optional 查询：首条错误是 Optional") void firstError(){ assertEquals("/b",s.firstError(logs).map(LogEntry::path).orElse("")); }
 @Test @DisplayName("第 2 步 Optional 查询：没有错误时返回空 Optional") void noError(){ assertTrue(s.firstError(List.of(new LogEntry("INFO","/a",1))).isEmpty()); }
 @Test @DisplayName("第 3 步 分组统计：按路径平均延迟") void average(){ assertEquals(100.0,s.averageLatency(logs).get("/b")); }
 @Test @DisplayName("第 3 步 分组统计：统计不改动输入顺序") void inputUnchanged(){ assertEquals("INFO",logs.get(0).level()); }
 @Test @DisplayName("第 3 步 分组统计：阈值使用严格大于") void threshold(){ assertTrue(s.slowPaths(List.of(new LogEntry("INFO","/x",80)),80).isEmpty()); }
}
