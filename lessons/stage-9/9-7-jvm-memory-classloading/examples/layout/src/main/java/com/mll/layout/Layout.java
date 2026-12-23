package com.mll.layout;

import org.openjdk.jol.info.ClassLayout;

/** 用 JOL 看对象的头、字段和填充各占几个字节。 */
public final class Layout {
    private Layout() {}

    // region tool-call
    static class ToolCall {
        boolean approved;
        long startedAt;
        int attempts;
        String name;
    }
    // endregion tool-call

    public static void main(String[] args) {
        // region print
        ToolCall call = new ToolCall();
        System.out.println(ClassLayout.parseInstance(call).toPrintable());
        // endregion print
        // region array
        System.out.println(ClassLayout.parseInstance(new int[3]).toPrintable());
        // endregion array
        // region hash
        call.hashCode();
        System.out.println("调用 hashCode 之后：");
        System.out.println(ClassLayout.parseInstance(call).toPrintable());
        // endregion hash
    }
}
