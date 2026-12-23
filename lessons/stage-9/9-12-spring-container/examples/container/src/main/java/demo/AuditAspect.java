package demo;

import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.stereotype.Component;

// region aspect
@Aspect
@Component
public class AuditAspect {
    @Around("@annotation(demo.Audited)")
    public Object audit(ProceedingJoinPoint call) throws Throwable {
        String name = call.getSignature().getName();
        Object input = call.getArgs()[0];
        long begin = System.nanoTime();
        String outcome = "成功";
        try {
            return call.proceed(); // 执行原来的方法，把返回值交还给调用方
        } catch (Throwable failure) {
            outcome = "失败";
            throw failure; // 记下来，再原样抛出去
        } finally {
            long millis = (System.nanoTime() - begin) / 1_000_000;
            String what = name + " " + input + " " + outcome;
            System.out.println("[审计] " + what + "，" + millis + " 毫秒");
        }
    }
}
// endregion aspect
