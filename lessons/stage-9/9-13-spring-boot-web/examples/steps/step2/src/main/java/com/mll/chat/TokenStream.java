package com.mll.chat;

// region interface
/** 一次正在生成的回复。 */
public interface TokenStream extends AutoCloseable {
    /**
     * 等到下一片文字再返回；回复结束时返回 null。
     * 模型出错，或流已经关闭时，抛出 ModelException。
     */
    String next();

    /**
     * 停止生成。可以在别的线程里调用，正在等待的 next 会马上
     * 抛出 ModelException；可以重复调用。
     */
    @Override
    void close();
}
// endregion interface
