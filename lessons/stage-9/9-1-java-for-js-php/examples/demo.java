import com.example.basics.*;
public class GradeMain {
 public static void main(String[] a) {
  check("金额保存分", () -> new Money(1250).cents()==1250);
  check("金额相加返回新值", () -> new Money(250).add(new Money(75)).cents()==325);
  check("金额拒绝负数", () -> { try { new Money(-1); return false; } catch (IllegalArgumentException e) { return true; }});
  check("文本首字母大写", () -> TextTools.capitalize("java").equals("Java"));
  check("slug 清理空白和符号", () -> TextTools.slug(" Java / Streams ").equals("java-streams"));
  check("问候处理空名字", () -> new Greeter().greet(" ").equals("Hello, friend!"));
  check("问候会去掉两端空白", () -> new Greeter().greet(" Ada ").equals("Hello, Ada!"));
 }
 static void check(String n, Check c) { try { if(c.ok()) System.out.println("PASS|"+n); else System.out.println("FAIL|"+n+"|期望：通过|实际：未通过"); } catch(Throwable e){System.out.println("FAIL|"+n+"|期望：通过|实际："+e.getClass().getSimpleName());} }
 interface Check { boolean ok(); }
}