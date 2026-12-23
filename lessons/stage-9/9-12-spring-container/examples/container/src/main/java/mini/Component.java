package mini;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/** 贴在类上的标记：这个类交给容器创建。它自己什么也不做。 */
// region annotation
@Retention(RetentionPolicy.RUNTIME) // 运行时还能读到
@Target(ElementType.TYPE) // 只能贴在类上
public @interface Component {}
// endregion annotation
