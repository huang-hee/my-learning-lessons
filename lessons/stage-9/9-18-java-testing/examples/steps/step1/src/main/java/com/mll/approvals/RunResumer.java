package com.mll.approvals;

/** 告诉 Agent 接着跑。真正的实现在别的服务里。 */
public interface RunResumer {
    void resume(String runId, boolean approved);
}
