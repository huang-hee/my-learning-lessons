package com.mll.lesson;

import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.springframework.stereotype.Component;

/** 给标了 @Audited 的方法记下工具名、是否成功和耗时。 */
// region aspect
@Aspect
@Component
public class AuditAspect {
    private final AuditLog log;

    public AuditAspect(AuditLog log) {
        this.log = log;
    }

    @Around("@annotation(com.mll.lesson.Audited) && args(call)")
    public Object audit(ProceedingJoinPoint point, ToolCall call)
            throws Throwable {
        long begin = System.nanoTime();
        boolean ok = false;
        try {
            Object result = point.proceed();
            ok = true;
            return result;
        } finally {
            long millis = (System.nanoTime() - begin) / 1_000_000;
            log.add(new AuditLog.Entry(call.tool(), ok, millis));
        }
    }
}
// endregion aspect
