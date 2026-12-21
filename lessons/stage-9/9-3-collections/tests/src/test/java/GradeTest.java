import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import com.example.collections.*;
class GradeTest {
 private final CollectionPlanner p=new CollectionPlanner();
 @Test @DisplayName("第 1 步 顺序去重：有序去重") void unique(){ assertEquals(List.of("delta","alpha","charlie","bravo"),p.uniqueInOrder(List.of("delta","alpha","delta","charlie","bravo"))); }
 @Test @DisplayName("第 1 步 顺序去重：计数合并") void count(){ assertEquals(Map.of("ada",2,"bob",1),p.countByUser(List.of("ada","bob","ada"))); }
 @Test @DisplayName("第 2 步 键值统计：计数保持首次键顺序") void order(){ assertEquals(List.of("bob","ada"),new ArrayList<>(p.countByUser(List.of("bob","ada")).keySet())); }
 @Test @DisplayName("第 2 步 键值统计：排行榜按数量降序") void ranking(){ assertEquals(List.of("ada","cy"),p.topUsers(Map.of("ada",3,"bob",1,"cy",2),2)); }
 @Test @DisplayName("第 3 步 不可变快照：排行榜同分按名字稳定排序") void tie(){ assertEquals(List.of("ada","bob"),p.topUsers(Map.of("bob",2,"ada",2),2)); }
 @Test @DisplayName("第 3 步 不可变快照：快照不受源列表修改影响") void snapshot(){ var src=new ArrayList<>(List.of("a")); var out=p.snapshot(src); src.add("b"); assertEquals(List.of("a"),out); }
}
