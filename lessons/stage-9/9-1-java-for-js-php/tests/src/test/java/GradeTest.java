import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import com.example.basics.*;
class GradeTest {
 @Test @DisplayName("第 1 步 金额值对象：金额保存分") void moneyCents(){ assertEquals(1250,new Money(1250).cents()); }
 @Test @DisplayName("第 1 步 金额值对象：金额相加返回新值") void moneyAdd(){ Money original=new Money(250); Money result=original.add(new Money(75)); assertEquals(325,result.cents()); assertNotSame(original,result); assertEquals(250,original.cents()); }
 @Test @DisplayName("第 2 步 边界校验：金额拒绝负数") void moneyRejectsNegative(){ assertThrows(IllegalArgumentException.class,()->new Money(-1)); }
 @Test @DisplayName("第 2 步 文本工具：文本首字母大写") void capitalize(){ assertEquals("Java",TextTools.capitalize("java")); }
 @Test @DisplayName("第 2 步 文本工具：首字母大写保留空边界") void capitalizeBoundaries(){ assertNull(TextTools.capitalize(null)); assertEquals("",TextTools.capitalize("")); assertEquals("Java",TextTools.capitalize("java")); }
 @Test @DisplayName("第 3 步 完整工具：slug 清理空白和符号") void slug(){ assertEquals("java-streams",TextTools.slug(" Java / Streams ")); }
 @Test @DisplayName("第 3 步 完整工具：问候处理空名字") void greetBlank(){ assertEquals("Hello, friend!",new Greeter().greet(" ")); }
 @Test @DisplayName("第 3 步 完整工具：问候会去掉两端空白") void greetTrim(){ assertEquals("Hello, Ada!",new Greeter().greet(" Ada ")); }
 @Test @DisplayName("第 3 步 完整工具：问候处理 null 名字") void greetNull(){ assertEquals("Hello, friend!",new Greeter().greet(null)); }
}
