import com.example.collections.*; import java.util.*;
public class GradeMain {
 public static void main(String[] a){var p=new CollectionPlanner();
  check("有序去重",()->p.uniqueInOrder(List.of("a","b","a","c")).equals(List.of("a","b","c")));
  check("计数合并",()->p.countByUser(List.of("ada","bob","ada")).equals(Map.of("ada",2,"bob",1)));
  check("计数保持首次键顺序",()->new ArrayList<>(p.countByUser(List.of("bob","ada")).keySet()).equals(List.of("bob","ada")));
  check("排行榜按数量降序",()->p.topUsers(Map.of("ada",3,"bob",1,"cy",2),2).equals(List.of("ada","cy")));
  check("排行榜同分按名字稳定排序",()->p.topUsers(Map.of("bob",2,"ada",2),2).equals(List.of("ada","bob")));
  check("快照不受源列表修改影响",()->{var src=new ArrayList<>(List.of("a"));var out=p.snapshot(src);src.add("b");return out.equals(List.of("a"));});
 } static void check(String n,Check c){try{if(c.ok())System.out.println("PASS|"+n);else System.out.println("FAIL|"+n+"|期望：通过|实际：未通过");}catch(Throwable e){System.out.println("FAIL|"+n+"|期望：通过|实际："+e.getClass().getSimpleName());}} interface Check{boolean ok();}
}