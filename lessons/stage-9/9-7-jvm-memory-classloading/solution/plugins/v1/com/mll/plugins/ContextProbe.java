package com.mll.plugins;

import com.mll.lesson.Tool;

/** 报告自己运行时看到的线程上下文类加载器叫什么；输入「出错」时抛异常。 */
public class ContextProbe implements Tool {
    @Override
    public String run(String input) {
        if (input.equals("出错")) throw new IllegalStateException("插件里出错了");
        return Thread.currentThread().getContextClassLoader().getName();
    }
}
