package com.mll.bridge;

import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

// region secret
/** 一个密钥。去掉了首尾的空白；打印出来只有 ***，要用时调用 value()。 */
public final class Secret {
    private final String value;

    /** 密钥常从文件里读，末尾带着一个换行。 */
    public Secret(String raw) {
        this.value = raw.strip();
    }

    public String value() {
        return value;
    }

    @Override
    public String toString() {
        return "***";
    }
    // endregion secret

    /** 启动时检查。value 是环境变量的名字，写进提示；密钥本身不写。 */
    @Target(ElementType.FIELD)
    @Retention(RetentionPolicy.RUNTIME)
    @Constraint(validatedBy = Checker.class)
    public @interface Required {
        String value();

        int min() default 1;

        String message() default "";

        Class<?>[] groups() default {};

        Class<? extends Payload>[] payload() default {};
    }

    static final class Checker implements ConstraintValidator<Required, Secret> {
        private Required rule;

        @Override
        public void initialize(Required rule) {
            this.rule = rule;
        }

        @Override
        public boolean isValid(Secret secret, ConstraintValidatorContext context) {
            String problem = problem(secret);
            if (problem == null) return true;
            context.disableDefaultConstraintViolation();
            context.buildConstraintViolationWithTemplate(problem).addConstraintViolation();
            return false;
        }

        private String problem(Secret secret) {
            String name = rule.value();
            if (secret == null || secret.value.isEmpty()) return "没有设置环境变量 " + name;
            // 换行、控制字符放不进请求头；全角字符多半是复制时带进来的
            if (!secret.value.matches("[ -~]+")) return name + " 里有换行、控制字符或全角字符";
            if (secret.value.length() < rule.min()) return name + " 至少 " + rule.min() + " 个字符";
            return null;
        }
    }
}
