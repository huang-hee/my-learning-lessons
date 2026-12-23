package com.mll.notify;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/** 运行的状态。 */
@Service
public class RunService {
    private final JdbcClient jdbc;

    public RunService(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 把正在执行的运行改成 status（succeeded 或 failed），并通知用户。
     * 运行不存在或已经结束时抛出 IllegalStateException。
     */
    public void finish(String runId, String status, String detail) {
        throw new UnsupportedOperationException("TODO 第 1 步");
    }
}
