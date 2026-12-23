package com.mll.agentcore;

/** 还没写的部分。请求走到这里时返回 501，判题输出里会写出是第几步、哪个方法。 */
public class Todo extends RuntimeException {

    private Todo(String message) {
        super(message);
    }

    public static Todo unfinished(int step, String method) {
        return new Todo("第 " + step + " 步还没完成：" + method);
    }
}
