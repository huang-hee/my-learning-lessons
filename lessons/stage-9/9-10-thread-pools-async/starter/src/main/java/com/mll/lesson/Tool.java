package com.mll.lesson;

/** 一个工具。执行时会占着线程等，被中断时应当抛出 InterruptedException。 */
@FunctionalInterface
public interface Tool {
    String run(String args) throws Exception;
}
