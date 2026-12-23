package com.mll.lesson;

/** 一个工具：名字、调用哪个上游、怎么执行。几个工具可以共用一个上游。 */
public record Tool(String name, String upstream, Work work) {
    /** 阻塞式的调用，做完才返回；被中断时抛出 InterruptedException。 */
    @FunctionalInterface
    public interface Work {
        String run(String input) throws Exception;
    }
}
