package com.mll.agentcore.llm;

import com.mll.agentcore.domain.RunError;
import java.util.Map;

/** 模型服务的问题。code 是规格 5.5 里的任务错误码，任务以它结束。 */
public class ModelException extends RuntimeException {

    private final RunError error;

    public ModelException(String code, String message) {
        this(code, message, null, null);
    }

    public ModelException(String code, String message, Throwable cause) {
        this(code, message, null, cause);
    }

    public ModelException(String code, String message, Map<String, Object> details, Throwable cause) {
        super(message, cause);
        this.error = new RunError(code, message, details);
    }

    public RunError error() {
        return error;
    }
}
