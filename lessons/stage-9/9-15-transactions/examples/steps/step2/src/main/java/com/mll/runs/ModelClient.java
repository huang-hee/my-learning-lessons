package com.mll.runs;

/** 调用模型。真实的实现要等几秒，中间可能失败。 */
public interface ModelClient {
    String reply(String question);
}
