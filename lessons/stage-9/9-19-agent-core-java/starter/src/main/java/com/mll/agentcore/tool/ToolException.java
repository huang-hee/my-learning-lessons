package com.mll.agentcore.tool;

/** 工具自身出错（如除以零）。错误会作为工具结果交给模型，任务继续。 */
public class ToolException extends RuntimeException {

    public ToolException(String message) {
        super(message);
    }
}
