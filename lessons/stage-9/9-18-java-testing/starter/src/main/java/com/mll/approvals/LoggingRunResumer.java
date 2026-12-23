package com.mll.approvals;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** 先占个位置，只写一行日志。 */
@Component
public class LoggingRunResumer implements RunResumer {
    private static final Logger log = LoggerFactory.getLogger(LoggingRunResumer.class);

    @Override
    public void resume(String runId, boolean approved) {
        log.info("运行 {} 继续，{}", runId, approved ? "执行工具" : "跳过工具");
    }
}
