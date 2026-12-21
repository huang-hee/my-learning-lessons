import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import com.example.events.*;
class GradeTest {
 private final UserSignedUp signup=new UserSignedUp("u1","ada@example.com"); private final FileUploaded file=new FileUploaded("f1","/tmp/a.txt",42);
 @Test @DisplayName("第 1 步 记录模型：记录按组件访问") void recordAccess(){ assertEquals("u1",signup.id()); assertEquals("ada@example.com",signup.email()); }
 @Test @DisplayName("第 1 步 记录模型：密封事件统一 id") void sealedId(){ assertEquals("f1",file.id()); }
 @Test @DisplayName("第 1 步 记录模型：Event 保持密封变体边界") void sealedContract(){ assertTrue(Event.class.isSealed()); assertEquals(Set.of(UserSignedUp.class,FileUploaded.class),Set.of(Event.class.getPermittedSubclasses())); }
 @Test @DisplayName("第 2 步 泛型信封：泛型信封保留事件") void genericEnvelope(){ assertEquals("ada@example.com",new EventEnvelope<>(signup,10).event().email()); }
 @Test @DisplayName("第 2 步 泛型信封：记录校验发生时间") void validateTime(){ assertThrows(IllegalArgumentException.class,()->new EventEnvelope<>(file,-1)); }
 @Test @DisplayName("第 3 步 穷举处理：switch 覆盖注册事件") void signupDescribe(){ assertEquals("signup:ada@example.com",new EventEnvelope<>(signup,10).describe()); }
 @Test @DisplayName("第 3 步 穷举处理：switch 覆盖文件事件") void fileDescribe(){ assertEquals("file:/tmp/a.txt:42",new EventEnvelope<>(file,10).describe()); }
}
