package com.mll.agentcore.config;

/** 配置或环境不对、不能启动。reason 说发生了什么，action 说怎么改。 */
public class StartupException extends RuntimeException {

    private final String action;

    public StartupException(String reason, String action) {
        this(reason, action, null);
    }

    public StartupException(String reason, String action, Throwable cause) {
        super(reason, cause);
        this.action = action;
    }

    public String action() {
        return action;
    }
}
