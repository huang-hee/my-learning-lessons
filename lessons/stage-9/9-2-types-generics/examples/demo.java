import com.example.events.*;
public class GradeMain {
 public static void main(String[] a){
  var signup=new UserSignedUp("u1","ada@example.com"); var file=new FileUploaded("f1","/tmp/a.txt",42);
  check("记录按组件访问",()->signup.id().equals("u1")&&signup.email().equals("ada@example.com"));
  check("密封事件统一 id",()->file.id().equals("f1"));
  check("泛型信封保留事件",()->new EventEnvelope<>(signup,10).event().email().equals("ada@example.com"));
  check("记录校验发生时间",()->{try{new EventEnvelope<>(file,-1);return false;}catch(IllegalArgumentException e){return true;}});
  check("switch 覆盖注册事件",()->new EventEnvelope<>(signup,10).describe().equals("signup:ada@example.com"));
  check("switch 覆盖文件事件",()->new EventEnvelope<>(file,10).describe().equals("file:/tmp/a.txt:42"));
 }
 static void check(String n,Check c){try{if(c.ok())System.out.println("PASS|"+n);else System.out.println("FAIL|"+n+"|期望：通过|实际：未通过");}catch(Throwable e){System.out.println("FAIL|"+n+"|期望：通过|实际："+e.getClass().getSimpleName());}} interface Check{boolean ok();}
}