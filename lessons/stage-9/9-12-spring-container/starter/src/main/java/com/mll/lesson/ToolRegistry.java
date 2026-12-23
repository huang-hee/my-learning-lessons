package com.mll.lesson;

import java.util.Set;

/** 按名字找工具。 */
public class ToolRegistry {
    // 构造器要收下全部 Tool，再把下面两个方法补完

    public Set<String> names() {
        return Set.of();
    }

    public Tool find(String name) {
        throw new IllegalArgumentException("没有这个工具：" + name);
    }
}
