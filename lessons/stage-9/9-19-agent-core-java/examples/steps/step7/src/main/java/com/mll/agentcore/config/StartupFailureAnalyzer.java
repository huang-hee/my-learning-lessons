package com.mll.agentcore.config;

import org.springframework.boot.diagnostics.AbstractFailureAnalyzer;
import org.springframework.boot.diagnostics.FailureAnalysis;

/**
 * 启动失败时，Spring Boot 逐个询问 FailureAnalyzer 能不能解释这个异常。
 * 能解释的只打印原因和改法，不打印几百行堆栈。在 META-INF/spring.factories 里登记。
 */
public class StartupFailureAnalyzer extends AbstractFailureAnalyzer<StartupException> {

    @Override
    protected FailureAnalysis analyze(Throwable rootFailure, StartupException cause) {
        return new FailureAnalysis(cause.getMessage(), cause.action(), cause);
    }
}
